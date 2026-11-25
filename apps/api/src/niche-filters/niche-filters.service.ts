import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SchedulerRegistry } from "@nestjs/schedule";
import { CronJob } from "cron";
import { PrismaService } from "../common/prisma/prisma.service";
import { UpsertNicheFilterDto } from "./dto/upsert-niche-filter.dto";
import { buildSearchBrief } from "./search-brief";
import { AgentDispatchQueue } from "../common/queue/agent-dispatch.queue";
import { RealtimeGateway } from "../realtime/realtime.gateway";

/**
 * Part E6 scheduler supervisor: one dynamic CronJob per active NicheFilter,
 * keyed by filter id, driven by that filter's own scheduleCron/timezone
 * columns. This is what turns "100+ verified leads/day" from a manual
 * "Run now" click into something that actually happens on its own.
 */
function jobName(filterId: string): string {
  return `niche-filter:${filterId}`;
}

@Injectable()
export class NicheFiltersService implements OnModuleInit {
  private readonly logger = new Logger(NicheFiltersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly agentDispatch: AgentDispatchQueue,
    private readonly config: ConfigService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /** Registers a cron job for every active filter that already exists at boot. */
  async onModuleInit() {
    const activeFilters = await this.prisma.nicheFilter.findMany({ where: { active: true } });
    for (const filter of activeFilters) {
      this.registerJob(filter);
    }
    this.logger.log(`Scheduled ${activeFilters.length} active niche filter(s) on startup`);
  }

  findAllForOrg(orgId: string) {
    return this.prisma.nicheFilter.findMany({ where: { orgId }, orderBy: { createdAt: "desc" } });
  }

  async findOne(orgId: string, id: string) {
    const filter = await this.prisma.nicheFilter.findFirst({ where: { id, orgId } });
    if (!filter) throw new NotFoundException("Niche filter not found");
    return filter;
  }

  async create(orgId: string, dto: UpsertNicheFilterDto) {
    const filter = await this.prisma.nicheFilter.create({ data: { orgId, ...dto } });
    if (filter.active) this.registerJob(filter);
    return filter;
  }

  async update(orgId: string, id: string, dto: UpsertNicheFilterDto) {
    await this.findOne(orgId, id);
    // Edits take effect on the NEXT scheduled run only (Part F4) — the scheduler
    // always re-reads the current row when it fires, so no separate "apply"
    // step is needed. But the schedule/timezone/active-ness itself may have
    // changed, so the registered job needs to be replaced, not just left as-is.
    const updated = await this.prisma.nicheFilter.update({ where: { id }, data: dto });
    this.unregisterJob(updated.id);
    if (updated.active) this.registerJob(updated);
    return updated;
  }

  /** Creates (or replaces) the dynamic CronJob backing one niche filter. */
  private registerJob(filter: { id: string; orgId: string; scheduleCron: string; timezone: string }) {
    this.unregisterJob(filter.id);
    let job: CronJob;
    try {
      job = new CronJob(
        filter.scheduleCron,
        () => {
          this.runNow(filter.orgId, filter.id).catch((err) =>
            this.logger.error(`Scheduled run for niche filter ${filter.id} failed: ${(err as Error).message}`),
          );
        },
        null,
        true,
        filter.timezone,
      );
    } catch (err) {
      this.logger.error(
        `Invalid scheduleCron/timezone for niche filter ${filter.id} (${filter.scheduleCron} / ${filter.timezone}): ${(err as Error).message}`,
      );
      return;
    }
    this.schedulerRegistry.addCronJob(jobName(filter.id), job);
  }

  /**
   * Deletes a niche filter, keeping the leads it produced.
   *
   * Leads are detached (filterId set to null) rather than deleted. They are
   * real companies that were verified and may already be mid-sequence —
   * removing a targeting rule must never destroy the pipeline it built.
   *
   * Extraction runs ARE deleted: they are operational logs of this filter's
   * activity and are meaningless without it. That does shift the historical
   * duplicate-rate figure, which aggregates over runs, so the affected counts
   * are returned for the caller to show before confirming.
   *
   * The cron job is unregistered first. Doing it after the delete would leave a
   * window where a scheduled run fires against a filter that no longer exists.
   */
  async remove(orgId: string, id: string) {
    const filter = await this.prisma.nicheFilter.findFirst({ where: { id, orgId } });
    if (!filter) throw new NotFoundException(`Niche filter ${id} not found`);

    this.unregisterJob(id);

    const [leads, runs] = await Promise.all([
      this.prisma.lead.count({ where: { filterId: id } }),
      this.prisma.extractionRun.count({ where: { filterId: id } }),
    ]);

    await this.prisma.$transaction([
      this.prisma.lead.updateMany({ where: { filterId: id }, data: { filterId: null } }),
      this.prisma.campaign.updateMany({ where: { filterId: id }, data: { filterId: null } }),
      this.prisma.extractionRun.deleteMany({ where: { filterId: id } }),
      this.prisma.nicheFilter.delete({ where: { id } }),
    ]);

    this.logger.log(`Deleted niche filter ${id}: kept ${leads} lead(s), removed ${runs} run(s)`);
    return { deleted: true, leadsKept: leads, runsDeleted: runs };
  }

  /** Counts of what a delete would affect, so the UI can warn before doing it. */
  async deletionImpact(orgId: string, id: string) {
    const filter = await this.prisma.nicheFilter.findFirst({ where: { id, orgId } });
    if (!filter) throw new NotFoundException(`Niche filter ${id} not found`);

    const [leads, runs] = await Promise.all([
      this.prisma.lead.count({ where: { filterId: id } }),
      this.prisma.extractionRun.count({ where: { filterId: id } }),
    ]);
    return { leadsKept: leads, runsDeleted: runs };
  }

  private unregisterJob(filterId: string) {
    const name = jobName(filterId);
    if (this.schedulerRegistry.doesExist("cron", name)) {
      this.schedulerRegistry.deleteCronJob(name);
    }
  }

  /**
   * Manual trigger (Part E2: POST /niche-filters/:id/run-now). Opens an
   * ExtractionRun record and hands off to the Claude lead-gen agent service.
   * The agent call is fire-and-forget from the API's perspective — progress is
   * reported back via the agent calling POST /leads as it verifies each lead
   * and PATCH /extraction-runs/:id when it finishes (Part C1 sequence).
   */
  async runNow(orgId: string, id: string) {
    const filter = await this.findOne(orgId, id);

    // Campaign-level target enforcement (Part: proper Campaign system,
    // 2026-11-05) — a filter feeding the org's ACTIVE campaign must stop
    // once that campaign already has the leads it needs (targetLeads),
    // instead of every run blindly chasing the filter's own dailyTarget
    // regardless of how much the campaign still actually needs. Scoped to
    // filterId+ACTIVE specifically: a filter not currently feeding any
    // ACTIVE campaign (or feeding one that's PAUSED/COMPLETED) runs
    // unconstrained, same as before this change existed.
    const campaign = await this.prisma.campaign.findFirst({ where: { orgId, filterId: filter.id, status: "ACTIVE" } });
    let effectiveDailyTarget = filter.dailyTarget;
    // Campaign-fed runs are scoped to email-only research (Part: campaign
    // email-only scope, 2026-11-25) — website_audit and buyer_intelligence
    // dig up a website critique and a decision-maker/LinkedIn profile that a
    // pure email sequence has no use for; company_intelligence (the actual
    // "research this business" step the email drafts read) stays on. This
    // overrides only the copy of `filter` sent to this one run — the stored
    // NicheFilter row and its own disabledAgents setting (used when the
    // filter isn't feeding a campaign) are never mutated.
    let effectiveDisabledAgents = filter.disabledAgents;
    if (campaign) {
      const leadCount = await this.prisma.lead.count({ where: { campaignId: campaign.id } });
      const headroom = campaign.targetLeads - leadCount;
      if (headroom <= 0) {
        throw new BadRequestException(
          `"${campaign.name}" already has its target of ${campaign.targetLeads} leads — no more needed from this filter right now.`,
        );
      }
      effectiveDailyTarget = Math.min(filter.dailyTarget, headroom);
      effectiveDisabledAgents = Array.from(
        new Set([...filter.disabledAgents, "website_audit", "buyer_intelligence"]),
      );
    }

    const run = await this.prisma.extractionRun.create({
      data: { filterId: filter.id, status: "RUNNING" },
    });

    // searchBrief expands the stored taxonomy values into explained criteria.
    // Without it the worker only has raw enum tokens like MANUAL_WORKFLOWS,
    // which the model can't act on. `filter` is still sent so the worker
    // keeps the structured values it needs (orgId, dailyTarget, id) — with
    // dailyTarget/disabledAgents overridden to the campaign-aware values
    // above, never mutating the stored NicheFilter row itself.
    await this.agentDispatch.add({
      kind: "extraction_run",
      runId: run.id,
      orgId,
      filter: { ...filter, dailyTarget: effectiveDailyTarget, disabledAgents: effectiveDisabledAgents },
      searchBrief: buildSearchBrief(filter),
    });
    // The queue retries transient dispatch failures on its own (Part:
    // autonomous system) and notifies if they're exhausted — a run stuck in
    // RUNNING past that point is a genuine failure, not something this call
    // needs to guess at with its own try/catch.
    return run;
  }

  /**
   * Manual stop for a run in flight. Called directly (not through the
   * dispatch queue) because the user is waiting on the response, and there's
   * nothing to retry — either the worker is still tracking the run and stops
   * it, or it isn't and there's nothing to do.
   *
   * The worker's cancellation is cooperative and in-memory (see
   * claude_agent/runner.py): it stops starting new candidates but lets one
   * already in flight finish, and it only knows about runs it started itself
   * since its last restart. Either way this call marks the row CANCELLED
   * immediately so the UI reflects the stop request rather than waiting on
   * the worker's own final PATCH, which — for a run the worker has already
   * forgotten — would never come.
   */
  async cancelRun(orgId: string, filterId: string, runId: string) {
    const run = await this.prisma.extractionRun.findFirst({
      where: { id: runId, filterId },
      include: { filter: { select: { orgId: true } } },
    });
    if (!run || run.filter.orgId !== orgId) {
      throw new NotFoundException("Extraction run not found");
    }
    if (run.status !== "RUNNING") {
      return run;
    }

    const aiWorkersUrl = this.config.get<string>("AI_WORKERS_URL", "http://localhost:8000");
    try {
      await fetch(`${aiWorkersUrl}/lead-gen/runs/${runId}/cancel`, { method: "POST" });
    } catch (err) {
      // The worker being unreachable doesn't change what the user asked for
      // — still mark it cancelled below, rather than leaving the row stuck
      // RUNNING because the stop request itself couldn't be delivered.
      this.logger.warn(`cancel request for run ${runId} could not reach the AI workers: ${(err as Error).message}`);
    }

    const cancelled = await this.prisma.extractionRun.update({
      where: { id: runId },
      data: { status: "CANCELLED", finishedAt: new Date() },
    });

    this.realtime.emitToOrg(orgId, "extractionRun.progress", {
      runId: cancelled.id,
      filterId: cancelled.filterId,
      status: cancelled.status,
      leadsFound: cancelled.leadsFound,
      leadsVerified: cancelled.leadsVerified,
      duplicatesSkipped: cancelled.duplicatesSkipped,
      priorityMix: cancelled.priorityMix,
      error: cancelled.error,
    });

    return cancelled;
  }
}
