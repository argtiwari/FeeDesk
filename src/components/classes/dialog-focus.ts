import { useEffect, useRef } from "react";

// Move keyboard focus into the topmost confirmation and return it on dismiss.
export function useDialogFocus(open = true) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const previous = document.activeElement;
    dialog.focus({ preventScroll: true });
    function cycle(event: KeyboardEvent) {
      if (event.key !== "Tab" || !dialog) return;
      const controls = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          "button:enabled,select:enabled,input:enabled,textarea:enabled",
        ),
      );
      const first = controls[0],
        last = controls.at(-1);
      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === dialog)
      ) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    dialog.addEventListener("keydown", cycle);
    return () => {
      dialog.removeEventListener("keydown", cycle);
      if (previous instanceof HTMLElement)
        previous.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}
