import { Transform, Type } from "class-transformer";
import { IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, Min } from "class-validator";

/** Query params may arrive as a single string (one value picked) or a real
 *  array (repeated `?category=A&category=B`) depending on how many were
 *  selected -- Express/Nest only gives an array for the latter. Normalized
 *  to always be an array so the service never has to special-case either
 *  shape (Part: Job Search filter overhaul, 2026-12-02). */
function toArray({ value }: { value: unknown }): string[] | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const arr = Array.isArray(value) ? value : [value];
  return arr.map(String).filter((v) => v.trim().length > 0);
}

function toBool({ value }: { value: unknown }): boolean | undefined {
  if (value === undefined) return undefined;
  return value === true || value === "true" || value === "1";
}

/**
 * Comprehensive, server-side filter set for Job Search (Part: Job Search
 * filter overhaul, 2026-12-02, explicit user request — "har wo filter hona
 * chaiye jis ki base py hum jobs ko filter out kr sken... custom values ka
 * option... jahan price hai wahan slider... jahan time ka option hai wahan
 * time ka or duration ka har option"). Every field here is applied in
 * MarketJobsSearchService.search as a real Postgres WHERE clause over the
 * full synced `UpworkMarketJobPosting` table, not a client-side filter over
 * one already-loaded page — that's the actual fix for "sari jobs show nhi
 * ho rhi": pagination below is real COUNT+LIMIT/OFFSET against the whole
 * matching set, so every match is reachable by paging, with or without any
 * filter active.
 */
export class MarketJobsSearchQueryDto {
  /** Free-text custom keyword/value search (Part: explicit user request —
   *  "apni marxi ka keyword likh k... search kr skun") -- matched against
   *  title, description, and tagged skills. */
  @IsOptional() @IsString() q?: string;

  @IsOptional() @Transform(toArray) @IsArray() @IsString({ each: true }) category?: string[];
  @IsOptional() @Transform(toArray) @IsArray() @IsString({ each: true }) subcategory?: string[];
  @IsOptional() @Transform(toArray) @IsArray() @IsString({ each: true }) experienceLevel?: string[];
  @IsOptional() @Transform(toArray) @IsArray() @IsString({ each: true }) duration?: string[];
  @IsOptional() @Transform(toArray) @IsArray() @IsString({ each: true }) engagement?: string[];
  @IsOptional() @Transform(toArray) @IsArray() @IsString({ each: true }) country?: string[];
  @IsOptional() @Transform(toArray) @IsArray() @IsString({ each: true }) skills?: string[];

  @IsOptional() @IsIn(["ALL", "HOURLY", "FIXED"]) pricingType?: "ALL" | "HOURLY" | "FIXED";

  /** Budget range slider (Part: explicit user request — "jahan price hai
   *  wahan slider ka option") -- compared against fixedAmountValue for
   *  FIXED jobs and against the hourly min/max range (any overlap counts)
   *  for HOURLY jobs, so one slider covers both pricing types at once. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) priceMin?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) priceMax?: number;

  /** Posted-within window (Part: explicit user request — "jahan time ka
   *  option hai wahan time ka or duration ka har option") -- a plain hours
   *  count rather than a fixed enum, so the frontend can offer every preset
   *  Upwork itself does (1h/24h/3d/7d/30d) plus any custom value by just
   *  passing a different number; postedAfter/postedBefore cover an exact
   *  custom date range on top. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) postedWithinHours?: number;
  @IsOptional() @IsString() postedAfter?: string;
  @IsOptional() @IsString() postedBefore?: string;

  @IsOptional() @Transform(toBool) @IsBoolean() paymentVerifiedOnly?: boolean;
  @IsOptional() @Transform(toBool) @IsBoolean() enterpriseOnly?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minClientHires?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxApplicants?: number;

  @IsOptional()
  @IsIn(["NEWEST", "OLDEST", "BUDGET_HIGH", "BUDGET_LOW", "APPLICANTS_LOW", "APPLICANTS_HIGH"])
  sortBy?: "NEWEST" | "OLDEST" | "BUDGET_HIGH" | "BUDGET_LOW" | "APPLICANTS_LOW" | "APPLICANTS_HIGH";

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
