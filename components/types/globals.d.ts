declare module "__MERMAID_RUNTIME__" {
  export interface MermaidRuntime {
    initialize(config: unknown): void;
    parse(code: string): Promise<unknown>;
    render(id: string, code: string): Promise<{ svg: string }>;
  }
  const mermaid: MermaidRuntime;
  export default mermaid;
}

declare module "*.css" {
  const source: string;
  export default source;
}

declare module "uplot" {
  export default class uPlot {
    constructor(options: unknown, data: unknown[], target: HTMLElement);
    destroy(): void;
    setSize(size: { width: number; height: number }): void;
  }
}
