import { Suspense } from "react";
import { StudentManagementPrototype } from "@/components/students/student-directory";

export const metadata = {
  title: "Student Management Prototype | MyFeeDesk",
  robots: { index: false, follow: false },
};

// Development-only route (*.dev.tsx). Excluded completely from production static exports.
export default function StudentPrototypePage() {
  return (
    <Suspense
      fallback={
        <div role="status" style={{ padding: 32 }}>
          Loading student management prototype…
        </div>
      }
    >
      <StudentManagementPrototype />
    </Suspense>
  );
}
