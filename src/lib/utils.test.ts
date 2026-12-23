import { expect, it } from "vitest";
import { cn } from "./utils";
it("allows a caller to override button spacing while keeping responsive classes", () => {
  expect(cn("px-4 md:px-5", false, "px-2")).toBe("md:px-5 px-2");
});
