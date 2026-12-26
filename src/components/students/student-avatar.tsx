"use client";
import { avatarTone, initialsOf } from "@/lib/student-types";

export function StudentAvatar({
  name,
  seed,
  size = "md",
}: {
  name: string;
  seed: string;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const tone = avatarTone(seed);
  return (
    <span
      aria-hidden="true"
      className={`sm-avatar sm-avatar--${size} tone${tone}`}
    >
      {initialsOf(name)}
    </span>
  );
}
