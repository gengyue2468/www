(() => {
  const tagName = "list-collapse";
  if (customElements.get(tagName)) return;
  let nextId = 0;

  interface CollapseGroup {
    list: HTMLUListElement | HTMLOListElement;
    overflow: HTMLLIElement[];
    button: HTMLButtonElement;
    generatedId: string | null;
    expanded: boolean;
    expand: () => void;
  }

  class ListCollapse extends HTMLElement {
    controller: AbortController | null = null;
    groups: CollapseGroup[] = [];

    connectedCallback() {
      if (this.controller) return;
      const raw = this.getAttribute("limit");
      const limit = Number(raw);
      if (!/^(0|[1-9]\d*)$/.test(raw || "") || !Number.isSafeInteger(limit))
        return;
      this.controller = new AbortController();
      this.groups = [];

      // Only direct lists and direct items: a sublist belongs to its parent item.
      for (const list of this.querySelectorAll<
        HTMLUListElement | HTMLOListElement
      >(":scope > ul, :scope > ol")) {
        const items = [...list.children].filter(
          (item): item is HTMLLIElement =>
            item instanceof HTMLLIElement && !item.hidden,
        );
        const overflow = items.slice(limit);
        if (overflow.length === 0) continue;
        let generatedId: string | null = null;
        if (!list.id) {
          let candidate = `list-collapse-${++nextId}`;
          while (document.getElementById(candidate)) candidate = `list-collapse-${++nextId}`;
          generatedId = candidate;
          list.id = candidate;
        }
        const button = document.createElement("button");
        button.type = "button";
        button.className = "list-collapse-toggle";
        button.setAttribute("aria-controls", list.id);
        const group: CollapseGroup = {
          list,
          overflow,
          button,
          generatedId,
          expanded: false,
          expand: () => {},
        };
        const setExpanded = (expanded: boolean) => {
          group.expanded = expanded;
          for (const item of overflow) item.hidden = !expanded;
          button.setAttribute("aria-expanded", String(expanded));
          button.textContent = expanded
            ? "收起"
            : `展开剩余 ${overflow.length} 项`;
        };
        group.expand = () => setExpanded(true);
        button.addEventListener("click", () => setExpanded(!group.expanded), {
          signal: this.controller.signal,
        });
        list.after(button);
        this.groups.push(group);
        setExpanded(false);
      }

      // Anchor navigation should not land on a hidden item.
      const revealHash = () => {
        let id: string;
        try {
          id = decodeURIComponent(window.location.hash.slice(1));
        } catch {
          return;
        }
        const target = id ? document.getElementById(id) : null;
        if (!target) return;
        let revealed = false;
        for (const group of this.groups) {
          if (
            !group.expanded &&
            group.overflow.some((item) => item.contains(target))
          ) {
            group.expand();
            revealed = true;
          }
        }
        if (revealed) target.scrollIntoView({ block: "nearest" });
      };
      window.addEventListener("hashchange", revealHash, {
        signal: this.controller.signal,
      });
      revealHash();
    }

    disconnectedCallback() {
      this.controller?.abort();
      this.controller = null;
      for (const { list, overflow, button, generatedId } of this.groups || []) {
        for (const item of overflow) item.hidden = false;
        button.remove();
        if (generatedId && list.id === generatedId) list.removeAttribute("id");
      }
      this.groups = [];
    }
  }

  customElements.define(tagName, ListCollapse);
})();
