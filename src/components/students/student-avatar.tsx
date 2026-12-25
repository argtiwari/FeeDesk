"use client";
import { avatarTone, initialsOf } from "@/lib/student-types";

export function StudentAvatar({
  name,
  seed,
  photoUrl,
  size = "md",
}: {
  name: string;
  seed: string;
  photoUrl?: string;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const tone = avatarTone(seed);
  if (photoUrl) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={photoUrl}
        alt={name}
        className={`sm-avatar sm-avatar--${size} sm-avatar--photo`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`sm-avatar sm-avatar--${size} tone${tone}`}
    >
      {initialsOf(name)}
    </span>
  );
}
