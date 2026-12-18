import { useQuery } from "@tanstack/react-query";
import { licenseApi, LicenseFeatures } from "@/api/license";

const DEFAULT_FEATURES: LicenseFeatures = {
  quantities: false,
  tables: false,
  multi_cashier: false,
  b2b: false,
  hidden_mode: false,
};

export function useFeatures(options?: { enabled?: boolean }) {
  const { data, isLoading } = useQuery({
    queryKey: ["license-status"],
    queryFn: licenseApi.getStatus,
    staleTime: 60 * 60 * 1000,
    enabled: options?.enabled ?? true,
  });
  return { features: data?.features ?? DEFAULT_FEATURES, isLoading };
}
