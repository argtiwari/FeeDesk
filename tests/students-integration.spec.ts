import { test, expect, type Page } from "@playwright/test";
import { mock, submit, configured, fixture, institute } from "./auth-fixture";
async function setup(page: Page, role = "admin") {
  const scenario = await mock(page);
  scenario.role = role;
  const model = {
    stale: false,
    denied: false,
    failSearch: false,
    full: false,
    lastSeatTaken: false,
    expired: false,
    writes: [] as Record<string, unknown>[],
    operations: new Set<string>(),
  };
  const student = {
    id: "one",
    name: "Riya Rao",
    guardian_name: "Anu Rao",
    mobile: "9876543210",
    admitted_on: "2024-01-01",
    student_id: "STU-0001",
    batch_id: "a",
    active: true,
    version: 1,
    institute_id: institute.id,
  };
  const session = {
    id: "session",
    status: "active",
    kind: "ongoing",
    name: "Ongoing",
  };
  const course = {
    id: "class",
    name: "English",
    session_id: session.id,
    status: "active",
  };
  const batches = ["a", "b"].map((id, i) => ({
    id,
    session_id: session.id,
    class_id: course.id,
    status: "active",
    name: i ? "Evening" : "Morning",
    is_default: !i,
    capacity: 5,
  }));
  await page.route(fixture + "/rest/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const op = url.pathname.split("/").at(-1)!;
    const send = (json: unknown, status = 200) =>
      route.fulfill({
        status,
        json,
        headers: { "access-control-allow-origin": "*" },
      });
    if (req.method() === "GET") {
      if (
        ![
          "institute_subscriptions",
          "classes",
          "academic_sessions",
          "batches",
        ].includes(op)
      )
        return route.fallback();
      expect(url.searchParams.get("institute_id")).toBe("eq." + institute.id);
      switch (op) {
        case "classes":
          return send([course]);
        case "academic_sessions":
          return send([session]);
        case "batches":
          return send(batches);
        default:
          return send([
            {
              status: "active",
              starts_at: "2020-01-01",
              expires_at: model.expired ? "2021-01-01" : null,
            },
          ]);
      }
    }
    if (req.method() !== "POST") return route.fallback();
    const args = req.postDataJSON();
    expect(args.p_institute_id).toBe(institute.id);
    model.operations.add(op);
    switch (op) {
      case "student_counts":
        return send([
          {
            active_count: model.full ? 5 : student.active ? 1 : 0,
            inactive_count: student.active ? 0 : 1,
            student_limit: 5,
            batch_capacity: args.p_batch_id ? 5 : null,
          },
        ]);
      case "search_students":
        if (model.failSearch) return send({ code: "503" }, 400);
        if (args.p_query === "none") return send([]);
        if (args.p_query === "many") {
          if (args.p_after_id) {
            expect(args.p_after_id).toBe("24");
            return send([{ ...student, name: "Last student" }]);
          }
          return send(
            Array.from({ length: 26 }, (_, i) => ({
              ...student,
              id: String(i),
              name: "Student " + i,
            })),
          );
        }
        return send([student]);
      case "get_student_profile":
        return send({
          student:
            role === "admin"
              ? { ...student, address: "Old address", whatsapp_same: true }
              : student,
          events:
            role === "admin"
              ? [{ event_type: "baseline", id: 1, effective_date: null }]
              : [],
        });
      case "check_student_duplicates":
        return send([
          {
            ...student,
            match_kind:
              args.p_name === student.name
                ? "probable_duplicate"
                : "shared_mobile",
          },
        ]);
      case "admit_student":
      case "update_student_profile":
      case "transfer_student_batch":
      case "deactivate_student":
      case "reactivate_student":
        break;
      default:
        throw new Error(op);
    }
    model.writes.push(args);
    if (model.lastSeatTaken) {
      model.full = true;
      return send({ code: "23514" }, 400);
    }
    if (model.denied)
      return send({ code: "42501", message: "private detail" }, 403);
    if (model.stale) {
      model.stale = false;
      student.version++;
      return send({ code: "40001", message: "version mismatch" }, 400);
    }
    if (op === "admit_student" && model.writes.length === 1)
      return send({ code: "08006" }, 400);
    if (op !== "admit_student")
      expect(args.p_expected_version).toBe(student.version);
    student.version++;
    if (args.p_target_batch_id) student.batch_id = args.p_target_batch_id;
    student.active = op !== "deactivate_student";
    return send({
      student,
      event_id: student.version,
      replayed: op === "admit_student",
    });
  });
  return model;
}
async function open(page: Page) {
  await page.goto("/login/");
  await submit(page);
  await page.getByRole("link", { name: "Students", exact: true }).click();
  await expect(page.getByRole("progressbar")).toBeVisible();
}
if (configured && process.env.NEXT_PUBLIC_STUDENTS_ENABLED === "true") {
  test("student RPC lifecycle, duplicate, retry, version and capacity", async ({
    page,
    viewport,
  }) => {
    const model = await setup(page);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const profile = page.getByRole("button", { name: /Open profile for Riya/ });
    const capture = async (name: string) => {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(viewport!.width);
      if (process.env.STUDENT_SHOTS)
        await page.screenshot({
          animations: "disabled",
          path:
            process.env.STUDENT_SHOTS + "/" + name + viewport!.width + ".png",
        });
    };
    await open(page);
    await expect(profile).toBeVisible();
    await capture("directory");
    const search = page.getByLabel("Search students");
    await search.fill("many");
    await button("Next").click();
    await expect(
      page.getByRole("button", { name: /Open profile for Last student/ }),
    ).toBeVisible();
    await button("Previous").click();
    await expect(button("Next")).toBeEnabled();
    await search.fill("none");
    await expect(page.getByText("No students found.")).toBeVisible();
    await button("Reset filters").click();
    await button("Add student").click();
    await page.locator("#adm-name").fill("Riya Rao");
    await page.locator("#adm-guardian").fill("Anu Rao");
    await page.locator("#adm-mobile").fill("9876543210");
    await page.getByRole("button", { name: "Use guardian details" }).click();
    await page.locator("#adm-class").selectOption("class");
    await expect(button("Save student")).toBeEnabled();
    await capture("admission");
    await button("Save student").click();
    await button("Confirm separate admission").click();
    await button("Retry same request").click();
    await expect(profile).toBeVisible();
    expect(model.writes[0]).toMatchObject({
      p_confirm_duplicate: true,
      p_batch_id: "a",
    });
    expect(model.writes[1]).toEqual(model.writes[0]);
    await profile.click();
    await expect(page.getByText("Baseline", { exact: true })).toBeVisible();
    await capture("profile");
    await button("Edit details").click();
    await page.locator("#adm-address").fill("");
    model.stale = true;
    await button("Save changes").click();
    await button("Reload record").click();
    expect(model.writes.at(-1)?.p_clear_fields).toEqual(["address"]);
    await button("Edit details").click();
    await page.locator("#adm-name").fill("Riya R");
    await button("Save changes").click();
    await profile.click();
    await button("Transfer").click();
    await page.locator("#move-target").selectOption("b");
    await button("Confirm transfer").click();
    await button("Deactivate").click();
    await button("Deactivate student").click();
    await button("Reactivate").click();
    await page.locator("#move-target").selectOption("a");
    await button("Confirm reactivate").click();
    await expect(button("Transfer")).toBeVisible();
    expect(model.operations.size).toBe(9);
  });
  test("limited profile, read retry and revoked access", async ({ page }) => {
    const model = await setup(page, "accountant");
    model.failSearch = true;
    await open(page);
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    model.failSearch = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await page.getByRole("button", { name: /Open profile for Riya/ }).click();
    await expect(
      page.getByText("Student profile", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        /Edit details|Enrollment history|Deactivate student|Transfer/,
      ),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add student" }).click();
    await page.locator("#adm-name").fill("Riya Rao");
    await page.locator("#adm-guardian").fill("Anu Rao");
    await page.locator("#adm-mobile").fill("9876543210");
    await page.locator("#adm-class").selectOption("class");
    model.denied = true;
    await page.getByRole("button", { name: "Save student" }).click();
    await page
      .getByRole("button", { name: "Confirm separate admission" })
      .click();
    await expect(page.getByText(/Access unavailable/)).toBeVisible();
    await expect(page.getByText(/private detail|Riya Rao/)).toHaveCount(0);
  });
  test("full plan blocks admission and transfer checks destination seats", async ({
    page,
  }) => {
    const model = await setup(page);
    model.full = true;
    await open(page);
    await expect(
      page.getByRole("button", { name: "Add student" }),
    ).toBeDisabled();
    await page.getByRole("button", { name: /Open profile for Riya/ }).click();
    await page.getByRole("button", { name: "Transfer", exact: true }).click();
    await page.locator("#move-target").selectOption("b");
    const confirm = page.getByRole("button", { name: "Confirm transfer" });
    await expect(page.getByText(/No places available/)).toBeVisible();
    await expect(confirm).toBeDisabled();
    model.full = false;
    await page.locator("#move-target").selectOption("");
    await page.locator("#move-target").selectOption("b");
    await expect(confirm).toBeEnabled();
  });
  test("shared mobile allows siblings and a concurrent last seat refreshes capacity", async ({
    page,
  }) => {
    const model = await setup(page, "accountant");
    model.lastSeatTaken = true;
    await open(page);
    await page.getByRole("button", { name: "Add student" }).click();
    await page.locator("#adm-name").fill("Arun Rao");
    await page.locator("#adm-mobile").fill("9876543210");
    await page.getByRole("button", { name: "Use guardian details" }).click();
    await expect(page.locator("#adm-guardian")).toHaveValue("Anu Rao");
    await page.locator("#adm-class").selectOption("class");
    const save = page.getByRole("button", { name: "Save student" });
    await save.click();
    await page.getByRole("button", { name: "Back to details" }).click();
    await expect(page.getByText("Batch full", { exact: true })).toBeVisible();
    await expect(save).toBeDisabled();
    await expect(page.locator("#adm-name")).toHaveValue("Arun Rao");
    expect(model.writes).toHaveLength(1);
    expect(model.writes[0].p_confirm_duplicate).toBe(false);
  });
  test("expired subscription preserves reads", async ({ page }) => {
    const model = await setup(page);
    model.expired = true;
    await open(page);
    await expect(
      page.getByRole("button", { name: /Open profile for Riya/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Add student|Edit/ }),
    ).toHaveCount(0);
  });
} else if (configured) {
  test("disabled student feature does not load roster data", async ({
    page,
  }) => {
    const model = await setup(page);
    await page.goto("/login/");
    await submit(page);
    await page.getByRole("link", { name: "Students", exact: true }).click();
    await expect(page.getByText("Students coming soon")).toBeVisible();
    expect(model.operations.size).toBe(0);
  });
}
