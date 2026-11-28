import { parseEnvironment } from "@/lib/environment"

test("known environments parse; anything else is prod", () => {
  expect(parseEnvironment("dev")).toBe("dev")
  expect(parseEnvironment("staging")).toBe("staging")
  expect(parseEnvironment("prod")).toBe("prod")
  expect(parseEnvironment(undefined)).toBe("prod")
  expect(parseEnvironment("")).toBe("prod")
  expect(parseEnvironment("production'; drop")).toBe("prod")
})
