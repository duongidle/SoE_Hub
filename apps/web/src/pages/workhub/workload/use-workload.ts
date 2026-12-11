import { useQuery } from "@tanstack/react-query";
import { api, qs } from "@/lib/api";
import { WS } from "../api";
import { WORKLOAD_DAYS, type StaffWorkload, type WorkloadConfig, type WorkloadData } from "./workload-model";

/** The Workload of a person (mine when `personId` is empty): counted by the server from the settings, read here (design 8.1). */
export const useWorkload = (personId?: string, enabled = true) =>
  useQuery({ queryKey: [WS, "workload", personId ?? "me"], enabled, staleTime: 30_000, queryFn: () => api<WorkloadData>("GET", `/workspace/workload${qs({ person_id: personId, days: WORKLOAD_DAYS })}`) });

/** The Workload of the people under me, 20 a page. */
export const useStaffWorkload = (page: number, enabled = true) =>
  useQuery({ queryKey: [WS, "workload-staff", page], enabled, staleTime: 30_000, queryFn: () => api<StaffWorkload>("GET", `/workspace/workload/staff${qs({ days: WORKLOAD_DAYS, page })}`) });

/** Shifts, lunch, working days and my shift (every member may read them). */
export const useWorkloadConfig = (enabled = true) =>
  useQuery({ queryKey: [WS, "workload-config"], enabled, staleTime: 60_000, queryFn: () => api<WorkloadConfig>("GET", "/workspace/workload/config") });
