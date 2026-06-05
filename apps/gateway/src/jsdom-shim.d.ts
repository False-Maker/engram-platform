declare module "jsdom" {
  export class JSDOM {
    constructor(html?: string, options?: {
      url?: string;
      pretendToBeVisual?: boolean;
      runScripts?: string;
      beforeParse?: (window: Window & typeof globalThis) => void;
    });
    window: Window & typeof globalThis;
  }
}
