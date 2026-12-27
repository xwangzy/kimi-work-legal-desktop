/**
 * 设置页的一行（V16 V-7 / C）：左边标签、右边说明与控件。通用页的“字号、外观”与“文书与写作”页的“文书版式、写作偏好”
 * 共用这一套：标签列同宽、同字重，说明一律写在控件上方一行（短说明；长说明收进“了解更多”）。
 */
import type { ReactNode } from "react";

export function SettingRow({ label, hint, badge, id, side = false, children }: { label: ReactNode; hint?: ReactNode; badge?: ReactNode; id?: string; /** 只有一个控件的行：说明写在名称下面，控件靠右（原厂设置行的排法）。 */ side?: boolean; children?: ReactNode }) {
  if (side)
    return (
      <div className="setting-side" id={id}>
        <div className="setting-side-text">
          <b>
            {label}
            {badge}
          </b>
          {hint && <span>{hint}</span>}
        </div>
        {children}
      </div>
    );
  return (
    <div className="device-row setting-row" id={id}>
      <div className="device-k">
        {label}
        {badge}
      </div>
      <div className="setting-v">
        {hint && <div className="setting-hint">{hint}</div>}
        {children}
      </div>
    </div>
  );
}
