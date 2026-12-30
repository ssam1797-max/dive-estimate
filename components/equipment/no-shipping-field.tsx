"use client";

import { REPAIR_CATEGORY } from "@/lib/equipment/constants";

interface NoShippingFieldProps {
  id: string;
  category: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

/** "택배비 없음" 체크 칸 — 장비 추가/수정 화면 공용 */
export function NoShippingField({ id, category, checked, onChange, disabled }: NoShippingFieldProps) {
  const isRepair = category.trim() === REPAIR_CATEGORY;
  return (
    <div className="rounded-md border p-3">
      <label htmlFor={id} className="flex cursor-pointer items-center gap-2 text-sm font-medium">
        <input
          id={id}
          type="checkbox"
          className="size-4 accent-primary"
          checked={checked}
          disabled={disabled}
          aria-describedby={`${id}-help`}
          onChange={(e) => onChange(e.target.checked)}
        />
        택배비 없음
      </label>
      <p id={`${id}-help`} className="mt-1.5 pl-6 text-xs break-keep text-muted-foreground">
        {isRepair
          ? checked
            ? "IDC맵에서 주문을 받고, 택배비는 붙지 않습니다."
            : "수리 품목은 체크해야 IDC맵에 나옵니다. 지금은 나오지 않습니다."
          : "오버홀, 테스트, 대여처럼 보낼 물건이 없으면 체크하세요. IDC맵 주문에 택배비가 붙지 않습니다."}
      </p>
    </div>
  );
}
