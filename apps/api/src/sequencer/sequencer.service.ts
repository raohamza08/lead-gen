import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Queue, Worker, Job } from "bullmq";
import { NotificationCategory } from "@prisma/client";
import { PipelineStage } from "@leadgen/types";
import { PrismaService } from "../common/prisma/prisma.service";
import { DEFAULT_QUEUE_JOB_OPTIONS, getRedisConnection, QUEUE_NAMES } from "../common/queue/redis-connection";
import { SyncService } from "../sync/sync.service";
import { OrganizationService } from "../organization/organization.service";
import { AgentDispatchQueue } from "../common/queue/agent-dispatch.queue";
import { EmailProviderService } from "../email/email-provider.service";
import { NotificationsService } from "../notifications/notifications.service";

//: 3 business days between every step of the 5-email sequence (Part: 5-email
//: sequence, 2026-08-12). Weekends are skipped in the COUNT itself, not just
//: pushed off if the final day happens to land on one — see
//: businessDaysDelayMs — so "3 business days" means what it says regardless
//: of which day of the week a step lands on.
const SEQUENCE_WAIT_BUSINESS_DAYS = 3;

//: Which stage a wait started in this stage should land in next, and which
//: email step that stage exists to draft — the single source of truth
//: onStageEntered reads, instead of a growing if/else chain per stage.
const WAIT_AFTER: Partial<Record<PipelineStage, PipelineStage>> = {
  [PipelineStage.EMAIL_1_SENT]: PipelineStage.WAITING_EMAIL_2,
  [PipelineStage.EMAIL_2_SENT]: PipelineStage.WAITING_EMAIL_3,
  [PipelineStage.EMAIL_3_SENT]: PipelineStage.WAITING_EMAIL_4,
  [PipelineStage.EMAIL_4_SENT]: PipelineStage.WAITING_EMAIL_5,
};

/** How many business days from now, skipping Saturdays/Sundays in the count
 *  itself (not just the landing day) — 3 business days starting Thursday
 *  lands the following Tuesday, not Sunday pushed to Monday. */
function businessDaysDelayMs(days: number): number {
  const now = Date.now();
  const d = new Date(now);
  let count = 0;
  while (count < days) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) count++;
  }
  return d.getTime() - now;
}

/**
 * Owns the stage-driven email cadence for the 5-email sequence (Part:
 * 5-email sequence, 2026-08-12): Problem Trigger -> Industry Insight -> Proof
 * -> Soft Offer -> Breakup, each AI-drafted, 3 business days apart. Wait
 * timers are BullMQ delayed jobs, not a polling cron, so a wait is precise
 * and cancellable the instant a reply arrives (see cancelWaitTimer). The
 * worker that consumes those delayed jobs lives on this same service (not a
 * separate class) so it can drive stage transitions without a circular
 * dependency on LeadsService.
 */
@Injectable()
export class SequencerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SequencerService.name);
  private readonly waitQueue: Queue;
  private waitWorker?: Worker;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sync: SyncService,
    private readonly organization: OrganizationService,
    private readonly agentDispatch: AgentDispatchQueue,
    private readonly emailProvider: EmailProviderService,
    private readonly notifications: NotificationsService,
  ) {
    const connection = getRedisConnection();
    this.waitQueue = new Queue(QUEUE_NAMES.WAIT_TIMERS, { connection, defaultJobOptions: DEFAULT_QUEUE_JOB_OPTIONS });
  }

  onModuleInit() {
    this.waitWorker = new Worker(
      QUEUE_NAMES.WAIT_TIMERS,
      (job) => this.handleWaitJob(job),
      { connection: getRedisConnection() },
    );
    this.waitWorker.on("failed", (job, err) =>
      this.logger.error(`wait-timer job ${job?.id} failed: ${err.message}`),
    );
  }

  async onModuleDestroy() {
    await this.waitWorker?.close();
  }

  /**
   * Single dispatch point for every stage the sequence drives. Handles both
   * the automatic path (handleWaitJob transitions into a stage, then calls
   * this) and a human manually dragging a card straight into one of these
   * stages — both go through the exact same code here, so neither path can
   * silently do nothing the way the old GEMINI_DRAFTING-only special case
   * used to require a comment to explain.
   */
  async onStageEntered(leadId: string, stage: PipelineStage): Promise<void> {
    if (stage === PipelineStage.READY_FOR_OUTREACH) {
      // Email 1 is NO LONGER dispatched here (Part: budget-paced outreach
      // entry, 2026-12-09, explicit user request -- "when i move leads to
      // the ready state, the claude works then start on them, and the
      // number of leads for claude i set, should be worked on this time
      // only... i moved 100 leads and the claude limit is set to 5 then
      // only the top 5 will be worked on in the first hour, the next 5 in
      // the next and so on").
      //
      // Landing on READY_FOR_OUTREACH with a verified email IS the "due"
      // signal now, exactly like landing on a WAITING_EMAIL_N stage
      // already was -- DraftSchedulerWorker finds due leads oldest-first
      // and runs runOutreachEntryWork below, paced by the org's
      // claudeAgentCallsPerHour budget.
      //
      // Why this changed: the old comment here argued Email 1 was safe to
      // fire immediately because "new leads trickle in one at a time as
      // discovery finds them, not in a same-instant batch." Bulk campaign
      // assignment (Part: 2026-12-09) broke that premise -- confirmed live:
      // promoting 32 leads dispatched 32 agent runs inside 0.2 seconds
      // against a budget of 5/hour, and all 32 came back DEGRADED. There
      // is no longer any path where Email 1 escapes the budget.
      return;
    }

    const waitInto = WAIT_AFTER[stage];
    if (waitInto) {
      return this.scheduleWait(leadId, waitInto);
    }

    // Follow-up drafting (steps 2-5) no longer dispatches from here (Part:
    // Claude-budget-aware drip scheduler, 2026-11-05) -- landing on a
    // WAITING_EMAIL_N stage IS the "due" signal now, whether this
    // transition came from a wait timer elapsing or a human dragging a
    // card directly. DraftSchedulerWorker's own tick (see
    // draft-scheduler.worker.ts's own STEP_FOR_WAITING_STAGE) finds due
    // leads and calls dispatchEmailDraft itself, paced by the org's
    // claudeAgentCallsPerHour budget -- firing immediately here could
    // stampede dozens of simultaneous Claude calls if several leads'
    // 3-business-day waits happened to land at the same moment, with zero
    // control over when that AI spend actually happens relative to the
    // fixed daily send time.
    //
    // Email #1 above (READY_FOR_OUTREACH) deliberately still dispatches
    // immediately -- new leads trickle in one at a time as discovery finds
    // them (itself already serialized by ai-workers' own CLI concurrency
    // limit), not in a same-instant batch the way a whole cohort's
    // follow-up waits can land together, so it isn't the stampede risk
    // this change is for.
    // other stages are human- or reply-driven, not sequencer-driven
  }

  /**
   * Kicks off outreach for a lead already sitting at READY_FOR_OUTREACH —
   * setting up LinkedIn and dispatching Email 1 — the moment its email is
   * verified (Part: autonomous system). Every lead now lands at
   * READY_FOR_OUTREACH on creation/promotion (there's no earlier stage to
   * walk through any more), so this is just the verified-email gate that
   * used to sit ahead of it, called from wherever verifiedEmail can flip to
   * true: lead creation, CSV-promotion, enrichment landing verifiedEmail,
   * or the "Verify emails" bulk action.
   *
   * Both onStageEntered side effects (setUpLinkedin, dispatchEmailDraft) are
   * idempotent — a lead already past READY_FOR_OUTREACH, or already
   * outreach-dispatched, is a safe no-op to call this against again.
   */
  async maybeEnterOutreach(leadId: string): Promise<void> {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      select: { verifiedEmail: true },
    });
    if (!lead?.verifiedEmail) return;

    const state = await this.prisma.pipelineState.findUnique({ where: { leadId } });
    if (!state || state.stage !== PipelineStage.READY_FOR_OUTREACH) return;

    await this.onStageEntered(leadId, PipelineStage.READY_FOR_OUTREACH);
  }

  private async handleWaitJob(job: Job<{ leadId: string; nextStage: PipelineStage }>) {
    const { leadId, nextStage } = job.data;

    // A reply or manual override may have cancelled this timer already (Part C6);
    // re-check pipeline state before acting instead of trusting the queue alone.
    const state = await this.prisma.pipelineState.findUnique({ where: { leadId } });
    if (!state || state.waitJobId !== job.id) {
      this.logger.log(`Skipping stale wait job for lead ${leadId} (-> ${nextStage})`);
      return;
    }

    await this.prisma.pipelineState.update({
      where: { leadId },
      data: { stage: nextStage, previousStage: state.stage, enteredStageAt: new Date(), waitJobId: null },
    });
    await this.sync.onStageChanged(leadId, nextStage);
    await this.onStageEntered(leadId, nextStage);
  }

  /** LinkedIn task + copy draft, created in lockstep with Email #1 (Part C7).
   *  The actual send stays a human action (ToS/ban risk) — this only removes
   *  the blank-page problem for the person sending it.
   *
   *  Skipped entirely for a lead attached to a Campaign (Part: campaign
   *  email-only scope, 2026-11-25) — a Campaign's whole point is running a
   *  pure email sequence (search the company, send the sequence), not also
   *  opening a parallel LinkedIn track nobody running that campaign asked
   *  for. A lead with no campaignId (created before Campaigns existed, or
   *  via some other path) keeps the old behaviour unchanged. */
  /**
   * Every Claude-costing thing a lead needs on entering outreach, run on
   * that lead's own scheduled turn (Part: budget-paced outreach entry,
   * 2026-12-09, explicit user request). Called only by
   * DraftSchedulerWorker, which decides WHEN based on the org's
   * claudeAgentCallsPerHour budget — one lead per budget unit, oldest
   * waiting first.
   *
   * Grouped into one method on purpose: company research, the LinkedIn
   * draft and Email 1 all used to fire from three different places the
   * instant a lead was promoted, which is exactly what made a 100-lead
   * promotion a 100-lead stampede. Keeping them together means "this
   * lead's turn" is a single, countable unit of AI spend.
   *
   * Every step is individually idempotent (dispatchEmailDraft guards on an
   * existing message for the step; setUpLinkedin guards on an existing
   * LinkedinActivity; company_intelligence is safe to re-run), so a retry
   * or an overlapping tick can't double-charge a lead.
   */
  async runOutreachEntryWork(leadId: string): Promise<void> {
    const lead = await this.prisma.lead.findUnique({ where: { id: leadId }, select: { orgId: true } });
    if (!lead) return;

    // Company research, moved here from LeadsService.promoteLeadIds (Part:
    // 2026-12-09) so it's paced with the rest of this lead's work instead
    // of firing for every lead in a promoted batch at once.
    await this.agentDispatch.add({ kind: "company_intelligence", leadId, orgId: lead.orgId });
    await this.setUpLinkedin(leadId);
    await this.dispatchEmailDraft(leadId, 1);
  }

  private async setUpLinkedin(leadId: string) {
    const lead = await this.prisma.lead.findUniqueOrThrow({ where: { id: leadId } });
    if (lead.campaignId) return;

    const existingActivity = await this.prisma.linkedinActivity.findFirst({ where: { leadId } });
    if (!existingActivity) {
      await this.prisma.linkedinActivity.create({ data: { leadId, status: "NOT_STARTED" } });
    }
    if (lead.contactName) {
      await this.agentDispatch.add({ kind: "linkedin_draft", leadId, orgId: lead.orgId });
    }
  }

  /**
   * Dispatches an AI draft for one step of the 5-email sequence (Part:
   * 5-email sequence, 2026-08-12) — used by both the automatic path
   * (onStageEntered) and the manual retry (LeadsService.requestEmailDraft).
   * Retries and failure notification are the queue's job now (see
   * AgentDispatchWorker), not this method's — enqueueing itself only fails
   * if Redis itself is unreachable.
   *
   * Idempotent: a non-failed message already existing for this step means
   * skip — this is what makes moving a lead back a stage and forward again
   * a safe retry rather than a duplicate draft landing in the send queue
   * twice.
   */
  async dispatchEmailDraft(leadId: string, step: number): Promise<void> {
    const existing = await this.prisma.emailMessage.findFirst({ where: { leadId, sequenceStep: step } });
    if (existing) {
      if (existing.status !== "FAILED") return;
      await this.prisma.emailMessage.delete({ where: { id: existing.id } });
    }

    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      select: { orgId: true, industry: true },
    });
    if (!lead) return;

    // Without this, the drafting agent falls back to a hardcoded "our
    // company" identity — the Settings branding fields would silently only
    // affect nothing rather than every AI-drafted email.
    const branding = await this.organization.getBranding(lead.orgId);
    const orgContext = {
      name: branding.emailOrgName,
      services: "AI automation and lead-generation systems",
      tone_of_voice: "direct, warm, no jargon, no em dashes",
    };

    // Only Email 3 ("Proof") is allowed to reference a case study — see the
    // 5-email sequence spec. Fetched here rather than in the worker because
    // the worker never talks to the DB directly (Part B1).
    let caseStudy: { title: string; summary: string; metrics: unknown } | null = null;
    if (step === 3) {
      const cs = await this.prisma.caseStudy.findFirst({
        where: { orgId: lead.orgId, industry: lead.industry ?? undefined, status: "READY" },
      });
      if (cs) caseStudy = { title: cs.title, summary: cs.summary, metrics: cs.metrics };
    }

    // Marks this lead as actively preparing `step` (Part: Preparation
    // Pipeline / Sending Queue, 2026-09-01) — the single dispatch point for
    // every step's draft, so this is the one place that needs to reset a
    // previous step's stale COMPLETE/FAILED status the moment the next
    // step's preparation begins. PreparationPipelineService.evaluate() (fired
    // once this agent actually succeeds/fails) is what moves it beyond
    // IN_PROGRESS.
    await this.prisma.pipelineState.updateMany({
      where: { leadId },
      data: { preparationStatus: "IN_PROGRESS", preparationStep: step, preparationCompletedAt: null },
    });

    await this.agentDispatch.add({
      kind: "email_draft",
      leadId,
      orgId: lead.orgId,
      step,
      orgContext,
      caseStudy,
    });
  }

  /** Schedules the next automated step after a wait, storing the job id for
   *  cancellation.
   *
   *  jobId uses `-`, never `:` (Part: pipeline countdown fix, 2026-09-04) --
   *  BullMQ's Job.validateOptions rejects any custom jobId containing a
   *  colon UNLESS it splits into exactly 3 parts (a backward-compat carve-out
   *  for old repeatable-job ids). `wait:${leadId}:${nextStage}:${Date.now()}`
   *  splits into 4 and throws "Custom Id cannot contain :" on every single
   *  call -- this had been silently breaking scheduleWait since it was
   *  written: confirmed live, all ~150 promoted leads sitting at EMAIL_1_SENT
   *  forever, zero ever reaching WAITING_EMAIL_2, because this line always
   *  threw before nextActionAt/waitJobId could ever be set. */
  private async scheduleWait(leadId: string, nextStage: PipelineStage): Promise<void> {
    const delayMs = businessDaysDelayMs(SEQUENCE_WAIT_BUSINESS_DAYS);
    const job = await this.waitQueue.add(
      "advance",
      { leadId, nextStage },
      { delay: delayMs, jobId: `wait-${leadId}-${nextStage}-${Date.now()}` },
    );
    await this.prisma.pipelineState.update({
      where: { leadId },
      data: { waitJobId: job.id, nextActionAt: new Date(Date.now() + delayMs) },
    });
  }

  /** How overdue nextActionAt must be before recoverStuckWaits() will touch
   *  a lead — must clear normal BullMQ delayed-job latency (typically well
   *  under a minute) with real margin, so this never races a wait job
   *  that's simply about to fire on its own. */
  private static readonly STUCK_WAIT_GRACE_MS = 5 * 60 * 1000;

  /**
   * Self-heals a lead whose wait-timer delayed job never fired (Part:
   * pipeline wait sweep, 2026-09-08) — called by PipelineWaitSweepWorker's
   * repeatable tick, the same reconciliation shape AgentExecutionSweepWorker
   * already provides for agent-retry timers. WAIT_TIMERS jobs are one-shot
   * with no `attempts` configured (see scheduleWait), so a job lost to a
   * Redis eviction, an unhandled exception mid-handleWaitJob, or any other
   * one-off failure previously meant that lead's countdown finished but
   * nothing ever happened — confirmed live: 17 real leads sitting up to 4+
   * days past nextActionAt with their stage never advancing, zero automatic
   * recovery, exactly the "timer completes but doesn't retry itself" gap.
   *
   * Re-checks the actual BullMQ job before touching anything: a job that's
   * still delayed/waiting/active is left alone (it'll fire on its own, or
   * get caught by the NEXT sweep if it doesn't) — this only ever acts on a
   * job that's missing or failed, never races a healthy one.
   */
  async recoverStuckWaits(): Promise<void> {
    const cutoff = new Date(Date.now() - SequencerService.STUCK_WAIT_GRACE_MS);
    const stuck = await this.prisma.pipelineState.findMany({
      where: { waitJobId: { not: null }, nextActionAt: { lte: cutoff } },
      select: { leadId: true, stage: true, waitJobId: true },
      take: 200,
    });

    for (const state of stuck) {
      const nextStage = WAIT_AFTER[state.stage];
      if (!nextStage || !state.waitJobId) continue; // stage no longer wait-eligible (moved on already) or malformed row -- nothing to recover

      try {
        const job = await this.waitQueue.getJob(state.waitJobId);
        if (job) {
          const jobState = await job.getState();
          if (jobState === "delayed" || jobState === "waiting" || jobState === "active") continue; // healthy, let it fire
        }

        // Same effect as handleWaitJob's own success path -- this IS the
        // fallback for that path never running. Conditioned on waitJobId
        // still matching what was just fetched (same re-check handleWaitJob
        // itself does) -- a reply arriving between the query above and here
        // would have already run cancelWaitTimer and cleared waitJobId, and
        // this must not overwrite that with a stage advance the cancel was
        // specifically meant to prevent.
        const updated = await this.prisma.pipelineState.updateMany({
          where: { leadId: state.leadId, waitJobId: state.waitJobId },
          data: { stage: nextStage, previousStage: state.stage, enteredStageAt: new Date(), waitJobId: null },
        });
        if (updated.count === 0) {
          this.logger.log(`Skipping stuck-wait recovery for lead ${state.leadId} -- cancelled or already advanced concurrently`);
          continue;
        }
        await this.sync.onStageChanged(state.leadId, nextStage);
        await this.onStageEntered(state.leadId, nextStage);
        this.logger.warn(`Recovered stuck wait for lead ${state.leadId}: ${state.stage} -> ${nextStage} (job ${state.waitJobId} was lost/failed)`);
      } catch (err) {
        this.logger.error(`could not recover stuck wait for lead ${state.leadId}: ${(err as Error).message}`);
      }
    }
  }

  /**
   * Called when a reply is detected or a lead is manually marked Lost/Won
   * (Part C6: "reply detection short-circuits the sequence at every step").
   */
  async cancelWaitTimer(leadId: string) {
    const state = await this.prisma.pipelineState.findUnique({ where: { leadId } });
    if (!state?.waitJobId) return;
    const job = await this.waitQueue.getJob(state.waitJobId);
    if (job && (await job.isDelayed())) {
      await job.remove();
    }
    await this.prisma.pipelineState.update({ where: { leadId }, data: { waitJobId: null } });
  }

  /**
   * Records a genuine reply from a lead: writes an EmailEvent{REPLIED}
   * against their most-recently-SENT message, cancels any pending wait
   * timer, advances the lead to the REPLIED stage, and notifies. Extracted
   * (Part: Lead Upload Analytics / Email Performance / Ignore Groups,
   * 2026-09-01) from EmailWebhookController, which only ever reached this
   * via the Gmail-push/Graph-push webhook adapters — an unshipped Phase 2
   * path. The live path, plain IMAP polling (EmailHubSyncWorker), never
   * called it at all, so a real reply on any IMAP-only org produced zero
   * REPLIED events and the lead silently never left its waiting stage.
   * EmailHubSyncWorker now calls this too, for the exact same event, so
   * reply rate is accurate regardless of which sync path an org uses.
   *
   * Without an EmailEvent{REPLIED} row, reply rate has no row to count —
   * analytics reads REPLIED strictly from email_events, never from
   * PipelineStage alone (Part: analytics accuracy — do not infer historical
   * outcomes from current status).
   *
   * `orgId`, when the caller has one (EmailHubSyncWorker always does — it
   * knows which account, and therefore which org, it's syncing), scopes the
   * lookup so two orgs that happen to have a lead with the same email address
   * can never cross-attribute a reply. The Gmail/Graph webhook adapters have
   * no org context at all in their push payload (a separate, pre-existing
   * gap in an unshipped path, not introduced here) and still call this
   * without one — unchanged from before this method was extracted.
   */
  async recordReply(leadEmail: string, orgId?: string): Promise<{ ok: boolean; reason?: string }> {
    const lead = await this.prisma.lead.findFirst({ where: { email: leadEmail, ...(orgId ? { orgId } : {}) } });
    if (!lead) return { ok: false, reason: "unknown recipient" };

    const lastSent = await this.prisma.emailMessage.findFirst({
      where: { leadId: lead.id, status: "SENT" },
      orderBy: { sentAt: "desc" },
    });
    if (lastSent) {
      await this.prisma.emailEvent.create({ data: { messageId: lastSent.id, eventType: "REPLIED" } });
    }

    await this.cancelWaitTimer(lead.id);
    await this.prisma.pipelineState.update({
      where: { leadId: lead.id },
      data: { stage: PipelineStage.REPLIED, enteredStageAt: new Date() },
    });
    await this.sync.onStageChanged(lead.id, PipelineStage.REPLIED);

    // A genuine reply is the one stage change worth a notification — every
    // other automated hop (WAITING_EMAIL_N, EMAIL_N_SENT) is routine
    // automation progress, not something a salesperson needs pinged about.
    await this.notifications.notify(lead.orgId, {
      category: NotificationCategory.LEADS,
      type: "LEAD_REPLIED",
      severity: "WARNING",
      forceEmail: true,
      title: "Lead Replied",
      message: `${lead.companyName ?? "A lead"} replied to your outreach.`,
      leadId: lead.id,
      actionUrl: `/leads/${lead.id}`,
    });

    return { ok: true };
  }

  /**
   * Manual retry for a message that failed to send. Only FAILED is eligible:
   * resending an already-SENT message would email the same prospect twice.
   * Caller (LeadsService) verifies the message belongs to the org/lead before
   * calling this. One direct attempt outside the normal Preparation Pipeline
   * / Sending Queue flow (Part: 2026-09-01) — a human explicitly retrying a
   * terminally-failed send wants an immediate, definite outcome, not to wait
   * behind a schedule again; if it fails again the row shows FAILED with the
   * new reason immediately, and the operator decides whether to try again.
   */
  async resendFailedMessage(emailMessageId: string) {
    const message = await this.prisma.emailMessage.findUniqueOrThrow({ where: { id: emailMessageId } });
    if (message.status !== "FAILED") {
      throw new BadRequestException(`Only a failed email can be resent (this one is ${message.status})`);
    }
    const result = await this.emailProvider.sendMessageNow(emailMessageId);
    // No auto-retry follows a manual resend (see this method's docblock), so
    // a failure here is always terminal — same EmailEvent{FAILED} write as
    // SendingWorker's terminal branch, so a manually-retried-and-still-failed
    // message isn't invisible to the failure trend just because it went
    // through this path instead of the queue.
    if (result.status === "FAILED") {
      await this.prisma.emailEvent.create({ data: { messageId: emailMessageId, eventType: "FAILED" } });
    }
    return result;
  }
}
