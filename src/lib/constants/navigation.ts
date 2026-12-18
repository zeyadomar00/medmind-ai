import {
  BarChart3,
  Bot,
  CalendarDays,
  CheckSquare,
  Columns3,
  Headset,
  Inbox,
  LayoutDashboard,
  Megaphone,
  Sparkles,
  UserRound,
  Workflow,
  Users,
  UsersRound,
  Settings,
  type LucideIcon,
} from "lucide-react";
import type { TKey } from "@/i18n";

export type ModuleKey =
  | "dashboard"
  | "inbox"
  | "leads"
  | "pipeline"
  | "patients"
  | "appointments"
  | "tasks"
  | "automations"
  | "campaigns"
  | "analytics"
  | "aiAnalyst"
  | "aiReceptionist"
  | "team"
  | "settings";

export interface NavItem {
  key: ModuleKey;
  href: string;
  label: TKey;
  icon: LucideIcon;
  /** Delivery phase; anything > 1 renders a "coming soon" placeholder */
  phase: 1 | 2 | 3;
  badge?: "inbox" | "leads";
  /** Built ahead of its phase (no "Soon" badge) */
  ready?: boolean;
}

export const isReady = (item: Pick<NavItem, "phase" | "ready">) => item.phase === 1 || !!item.ready;

export interface NavGroup {
  key: string;
  label: TKey;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    key: "overview",
    label: "nav.groups.overview",
    items: [{ key: "dashboard", href: "/dashboard", label: "nav.dashboard", icon: LayoutDashboard, phase: 1 }],
  },
  {
    key: "crm",
    label: "nav.groups.crm",
    items: [
      { key: "inbox", href: "/inbox", label: "nav.inbox", icon: Inbox, phase: 1, badge: "inbox" },
      { key: "leads", href: "/leads", label: "nav.leads", icon: Users, phase: 1, badge: "leads" },
      { key: "pipeline", href: "/pipeline", label: "nav.pipeline", icon: Columns3, phase: 1 },
      { key: "patients", href: "/patients", label: "nav.patients", icon: UserRound, phase: 1 },
    ],
  },
  {
    key: "operations",
    label: "nav.groups.operations",
    items: [
      { key: "appointments", href: "/appointments", label: "nav.appointments", icon: CalendarDays, phase: 2, ready: true },
      { key: "tasks", href: "/tasks", label: "nav.tasks", icon: CheckSquare, phase: 2, ready: true },
    ],
  },
  {
    key: "growth",
    label: "nav.groups.growth",
    items: [
      { key: "automations", href: "/automations", label: "nav.automations", icon: Workflow, phase: 2, ready: true },
      { key: "campaigns", href: "/campaigns", label: "nav.campaigns", icon: Megaphone, phase: 2, ready: true },
    ],
  },
  {
    key: "insights",
    label: "nav.groups.insights",
    items: [
      { key: "analytics", href: "/analytics", label: "nav.analytics", icon: BarChart3, phase: 3, ready: true },
      { key: "aiAnalyst", href: "/ai-analyst", label: "nav.aiAnalyst", icon: Sparkles, phase: 3, ready: true },
      { key: "aiReceptionist", href: "/ai-receptionist", label: "nav.aiReceptionist", icon: Headset, phase: 3, ready: true },
    ],
  },
  {
    key: "admin",
    label: "nav.groups.admin",
    items: [
      { key: "team", href: "/team", label: "nav.team", icon: UsersRound, phase: 3, ready: true },
      { key: "settings", href: "/settings", label: "nav.settings", icon: Settings, phase: 3, ready: true },
    ],
  },
];

export const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);
export const AI_ICON = Bot;
