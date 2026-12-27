export interface IconData {
  box: string;
  fill: string;
  body: string;
  /** 描边图标：颜色、线宽、端点、拐角 */
  stroke?: [string, string, string, string];
}
export declare const ICONS: Record<string, IconData>;
