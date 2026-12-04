"use client";

/**
 * Sends the pressed button with a form, in browsers that do not.
 *
 * A form with two buttons ("Approve estimate" / "Yes, decline", "Save
 * draft" / "Publish") tells the server which was pressed by the button's
 * own name and value. React gathers a form with `new FormData(form,
 * button)`, and browsers from before spring 2023 (Chrome 111, Safari 16.3,
 * every iPhone that stopped at iOS 15) ignore the second argument without
 * a word: the form arrives with no button in it. Older Safari does not say
 * which button was pressed at all (`event.submitter`).
 *
 * On 2026-12-04 that was Svitlana pressing Book anyway in the Change crew
 * pop-up and being refused again each time: the press reached the server
 * as a plain Save. The same fault sat under a client approving an estimate.
 *
 * Runs once, when the app's script loads, and does nothing in a browser
 * that already sends the button. test/browser/book-anyway.spec.ts and
 * estimate.spec.ts press through it as an older browser.
 */
function sendPressedButton(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const w = window as unknown as { __sollosPressedButton?: boolean };
  if (w.__sollosPressedButton) return;
  w.__sollosPressedButton = true;

  try {
    // Which button was pressed, where the browser's submit event does not
    // say: the last submit button clicked, just before the event.
    if (typeof SubmitEvent === "undefined" || !("submitter" in SubmitEvent.prototype)) {
      let last: { el: HTMLElement; at: number } | null = null;
      document.addEventListener(
        "click",
        (event) => {
          const el = (event.target as Element | null)?.closest?.(
            "button, input[type='submit'], input[type='image']",
          ) as (HTMLButtonElement | HTMLInputElement) | null;
          if (!el || el.disabled) return;
          const type = (el.getAttribute("type") ?? "submit").toLowerCase();
          if (el.tagName === "BUTTON" ? type === "submit" : true) last = { el, at: Date.now() };
        },
        true,
      );
      Object.defineProperty(Event.prototype, "submitter", {
        configurable: true,
        get(this: Event) {
          if (this.type !== "submit" || !last || Date.now() - last.at > 1000) return null;
          const form = this.target as HTMLFormElement | null;
          return (last.el as HTMLButtonElement).form === form ? last.el : null;
        },
      });
    }

    // Does a gathered form carry the pressed button?
    const form = document.createElement("form");
    const button = document.createElement("button");
    button.name = "pressed";
    button.value = "1";
    form.appendChild(button);
    let carries = false;
    try {
      carries = new FormData(form, button).get("pressed") === "1";
    } catch {
      carries = false;
    }
    if (carries) return;

    const Native = window.FormData;
    const WithButton = function (form?: HTMLFormElement, submitter?: HTMLElement | null) {
      const data = form ? new Native(form) : new Native();
      const pressed = submitter as (HTMLButtonElement | HTMLInputElement) | null | undefined;
      if (form && pressed && pressed.name && !pressed.disabled) data.append(pressed.name, pressed.value);
      return data;
    } as unknown as typeof FormData;
    WithButton.prototype = Native.prototype;
    window.FormData = WithButton;
  } catch {
    // A browser this cannot patch is left as it was.
  }
}

sendPressedButton();

/** Rendered once in the root layout, so this file's script is on every page. */
export function PressedButtonShim() {
  return null;
}
