import { cookies } from "next/headers"
import { ENV_COOKIE, parseEnvironment, type Environment } from "@/lib/environment"

/** Server-side: the environment the signed-in operator has selected. */
export function currentEnvironment(): Environment {
  return parseEnvironment(cookies().get(ENV_COOKIE)?.value)
}
