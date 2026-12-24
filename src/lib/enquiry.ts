// WhatsApp expects an international number without the leading plus.
export function enquiryLink(
  number: string | undefined,
  plan?: string,
  students?: number,
) {
  const digits = number?.trim().replace(/^\+/, "");
  if (!digits || !/^[1-9]\d{7,14}$/.test(digits)) return null;
  const message = [
    "Hello MyFeeDesk,",
    plan
      ? "I am interested in the " + plan + " plan."
      : "I am interested in MyFeeDesk.",
    students &&
      "My institute has approximately " +
        students +
        (students === 1 ? " student." : " students."),
    "Please share more details.",
  ]
    .filter(Boolean)
    .join("\n");
  return "https://wa.me/" + digits + "?text=" + encodeURIComponent(message);
}
