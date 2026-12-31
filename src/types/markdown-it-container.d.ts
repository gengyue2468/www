declare module "markdown-it-container" {
  import MarkdownIt from "markdown-it";

  type Token = ReturnType<MarkdownIt["parse"]>[number];

  interface ContainerOptions {
    validate: (params: string) => boolean;
    render: (tokens: Token[], idx: number) => string;
  }

  function container(
    md: MarkdownIt,
    name: string,
    options: ContainerOptions,
  ): void;
  export = container;
}
