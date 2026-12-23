import { useQuery } from "@tanstack/react-query";
import { fetchPublicSettings } from "./storefrontApi";
import type { StoreSettings } from "./types";

/**
 * Public store identity (name, logo, tagline) for chrome that renders outside
 * the storefront data provider: sign-in screen, admin shell and skeletons.
 */
export function usePublicSettings() {
  return useQuery<StoreSettings>({
    queryKey: ["public-settings"],
    queryFn: fetchPublicSettings,
    staleTime: 60_000,
    retry: 1,
  });
}
