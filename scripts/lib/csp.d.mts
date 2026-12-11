export declare const CSP_DIRECTIVES: Record<string, string[]>;
export declare function buildCsp(options?: {
  themeHash?: string;
  nonce?: string;
  withScriptSrc?: boolean;
}): string;
export declare const HSTS: string;
