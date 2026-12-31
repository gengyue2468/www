export interface DialogElement extends HTMLElement {
  readonly open: boolean;
  showModal(): boolean;
  close(): void;
}
