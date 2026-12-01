import { cookies } from "next/headers"
import { ENV_COOKIE, parseEnvironment, type Environment } from "@/lib/environment"

/** Server-side: the environment the signed-in operator has selected. */
export async function currentEnvironment(): Promise<Environment> {
  return parseEnvironment((await cookies()).get(ENV_COOKIE)?.value)
}
