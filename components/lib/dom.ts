// Shared lightweight DOM and interactive UI helpers for client components.

export function el<T extends HTMLElement = HTMLElement>(
  tag: string,
  className = "",
  text?: string,
): T {
  const node = document.createElement(tag) as T;
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

interface DropdownChoicesOptions {
  choices: readonly (readonly [string, string])[];
  value: string;
  signal?: AbortSignal;
  onChange?: (key: string, text: string) => void;
}

/**
 * Populate a <site-dropdown> menu with mutually-exclusive choice buttons
 * and keep the trigger label and aria-pressed state synchronized.
 */
export function bindChoices(
  dropdown: Element | null,
  { choices, value, signal, onChange }: DropdownChoicesOptions,
): void {
  const menu = dropdown?.querySelector(".nav-dropdown-menu");
  const label = dropdown?.querySelector("[data-dropdown-label]");
  if (!menu) return;

  let current = value;
  const setLabel = (text: string) => {
    if (label && label.textContent !== text) label.textContent = text;
  };
  const initial = choices.find(([key]) => key === current);
  if (initial) setLabel(initial[1]);

  menu.replaceChildren(
    ...choices.map(([key, text]) => {
      const button = document.createElement("button");
      button.textContent = text;
      button.type = "button";
      button.dataset.value = key;
      button.setAttribute("aria-pressed", String(key === current));
      button.addEventListener(
        "click",
        () => {
          current = key;
          setLabel(text);
          for (const option of menu.querySelectorAll("button")) {
            option.setAttribute(
              "aria-pressed",
              String(option.dataset.value === key),
            );
          }
          menu.closest("details")?.removeAttribute("open");
          onChange?.(key, text);
        },
        signal ? { signal } : undefined,
      );
      return button;
    }),
  );
}
