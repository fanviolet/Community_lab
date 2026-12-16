import { Progress } from "@/components/ui/progress";
import { formatBytes } from "@/lib/personal-documents/constants";
import type { StorageUsageSummary } from "@/types/personal-document";

interface StorageUsageBarProps {
  usage: StorageUsageSummary;
}

export function StorageUsageBar({ usage }: StorageUsageBarProps) {
  const percent =
    usage.limitBytes > 0 ? Math.min(100, (usage.usedBytes / usage.limitBytes) * 100) : 0;
  const isNearLimit = percent >= 90;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4 text-sm">
        <span className="font-medium text-foreground">Dung lượng lưu trữ</span>
        <span className={isNearLimit ? "text-amber-600" : "text-muted-foreground"}>
          {formatBytes(usage.usedBytes)} / {formatBytes(usage.limitBytes)}
        </span>
      </div>
      <Progress value={percent} className="h-2" />
      <p className="text-xs text-muted-foreground">
        Còn lại: {formatBytes(usage.remainingBytes)}
      </p>
    </div>
  );
}
