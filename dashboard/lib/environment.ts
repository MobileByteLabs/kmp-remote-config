/**
 * The environment an operator is editing (migration 034): dev, staging or prod drafts, versions and
 * settings. Kept in a cookie rather than `?env=` because layouts never receive search params, and
 * the layout's staged-change count must agree with the page beneath it.
 */
export const ENVIRONMENTS = ["dev", "staging", "prod"] as const
export type Environment = (typeof ENVIRONMENTS)[number]
export const ENV_COOKIE = "rc-env"

/** Anything unknown — a missing cookie, a tampered value — is prod, the environment devices read by default. */
export function parseEnvironment(value: string | null | undefined): Environment {
  return (ENVIRONMENTS as readonly string[]).includes(value ?? "") ? (value as Environment) : "prod"
}
