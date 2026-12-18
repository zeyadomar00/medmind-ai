"use client";

import { useClinicSettings } from "@/hooks/use-clinic-settings";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import {
  AlarmClock,
  Bell,
  CalendarClock,
  CheckSquare,
  Languages,
  LogOut,
  Menu,
  MessageSquareDashed,
  Monitor,
  Moon,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  UserPlus,
  UserRound,
  Users,
} from "lucide-react";
import { Dialog } from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";
import { Avatar, Popover, PopoverContent, PopoverTrigger, Tooltip } from "@/components/ui/primitives";
import { Kbd } from "@/components/ui/display";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/overlays";
import { EmptyState } from "@/components/shared/states";
import { useI18n } from "@/i18n";
import { useDemoMode, useNotifications, useReference } from "@/hooks/queries";
import { useDialogs, useUi } from "@/stores/ui";
import type { NotificationItem } from "@/types/api";
import { cn } from "@/lib/utils";
import * as api from "@/lib/api";
import { SidebarContent, canResetDemo } from "./sidebar";

export function Topbar() {
  const { t } = useI18n();
  const show = useDialogs((s) => s.show);
  const [mobileNav, setMobileNav] = React.useState(false);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show("search");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show]);

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-2 border-b border-border bg-card/90 px-3 backdrop-blur-md sm:px-5">
      <Dialog open={mobileNav} onOpenChange={setMobileNav}>
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileNav(true)} aria-label={t("topbar.openMenu")}>
          <Menu />
        </Button>
        <SheetContent side="start" className="w-[264px] bg-sidebar">
          <SheetTitle className="sr-only">{t("app.name")}</SheetTitle>
          <SheetDescription className="sr-only">{t("app.tagline")}</SheetDescription>
          <SidebarContent onNavigate={() => setMobileNav(false)} />
        </SheetContent>
      </Dialog>

      {/* Search trigger */}
      <button
        onClick={() => show("search")}
        className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-muted/60 px-3 text-[13px] text-subtle-foreground shadow-xs transition-colors hover:border-border-strong sm:max-w-md"
      >
        <Search className="size-4 shrink-0" />
        <span className="truncate">
          <span className="hidden sm:inline">{t("topbar.search")}</span>
          <span className="sm:hidden">{t("topbar.searchShort")}</span>
        </span>
        <span className="ms-auto hidden items-center gap-0.5 sm:flex" dir="ltr">
          <Kbd>Ctrl</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>

      <div className="ms-auto flex items-center gap-1">
        <QuickCreate />
        <Notifications />
        <LanguageSwitch />
        <ThemeSwitch />
        <UserMenu />
      </div>
    </header>
  );
}

function QuickCreate() {
  const { t } = useI18n();
  const show = useDialogs((s) => s.show);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="primary" size="md" className="px-2.5 sm:px-3">
          <Plus />
          <span className="hidden sm:inline">{t("topbar.quickCreate")}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-52">
        <DropdownMenuItem onSelect={() => show("lead")}>
          <UserPlus /> {t("topbar.newLead")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => show("patient")}>
          <UserRound /> {t("topbar.newPatient")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => show("task")}>
          <CheckSquare /> {t("topbar.newTask")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => show("appointment")}>
          <CalendarClock /> {t("topbar.newAppointment")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const NOTIF_ICON: Record<NotificationItem["kind"], React.ComponentType<{ className?: string }>> = {
  new_lead: Users,
  overdue_task: AlarmClock,
  unassigned_conversation: MessageSquareDashed,
  appointment_soon: CalendarClock,
  ai_draft: Sparkles,
};

function Notifications() {
  const { t, l, fmt } = useI18n();
  const router = useRouter();
  const { data } = useNotifications();
  const read = useUi((s) => s.readNotifications);
  const markRead = useUi((s) => s.markNotificationsRead);
  const enabled = useClinicSettings().resolved.notifications;
  const items = (data ?? []).filter((n) => enabled[n.kind as keyof typeof enabled] !== false);
  const unread = items.filter((n) => !read.includes(n.id));
  const [open, setOpen] = React.useState(false);

  const label = (n: NotificationItem) => {
    const p: Record<string, string | number> = { ...n.params };
    if (n.kind === "new_lead") p.source = t(`sources.${n.params.source as "whatsapp"}`);
    if (n.kind === "unassigned_conversation") p.channel = t(`channels.${n.params.channel as "whatsapp"}`);
    return t(`notifications.${n.kind}`, p);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={t("topbar.notifications")}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className="relative" aria-label={t("topbar.notifications")}>
            <Bell />
            {unread.length > 0 && (
              <span className="absolute end-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] leading-none font-semibold text-white tabular">{unread.length > 9 ? "9+" : unread.length}</span>
            )}
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent className="w-[min(380px,calc(100vw-24px))] p-0">
        <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
          <span className="text-[13px] font-semibold">{t("topbar.notifications")}</span>
          {unread.length > 0 && (
            <Button variant="link" size="xs" className="text-[12px]" onClick={() => markRead(items.map((n) => n.id))}>
              {t("topbar.markAllRead")}
            </Button>
          )}
        </div>
        <div className="scrollbar-thin max-h-[420px] overflow-y-auto p-1">
          {items.length === 0 ? (
            <EmptyState compact icon={<Bell />} title={t("topbar.noNotifications")} hint={t("topbar.noNotificationsHint")} />
          ) : (
            items.map((n) => {
              const Icon = NOTIF_ICON[n.kind];
              const isUnread = !read.includes(n.id);
              return (
                <button
                  key={n.id}
                  onClick={() => {
                    markRead([n.id]);
                    setOpen(false);
                    router.push(n.href);
                  }}
                  className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-start hover:bg-accent"
                >
                  <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-border", n.kind === "ai_draft" ? "bg-ai-soft text-ai" : n.kind === "overdue_task" ? "bg-danger-soft text-danger" : "bg-muted text-muted-foreground")}>
                    <Icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium">{n.name ? l(n.name) : label(n)}</span>
                    <span className="block truncate text-[12px] text-muted-foreground">{label(n)}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-[11px] text-subtle-foreground">{fmt.ago(n.at)}</span>
                    {isUnread && <span className="size-1.5 rounded-full bg-primary" />}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function LanguageSwitch() {
  const { t, locale, setLocale } = useI18n();
  return (
    <Tooltip content={t("topbar.language")}>
      <Button
        variant="ghost"
        size="md"
        className="w-10 px-0 font-semibold"
        onClick={() => setLocale(locale === "en" ? "ar" : "en")}
        aria-label={t("topbar.language")}
      >
        {locale === "en" ? <span className="font-arabic text-[14px]">ع</span> : <span className="text-[12px] tracking-wide">EN</span>}
      </Button>
    </Tooltip>
  );
}

function ThemeSwitch() {
  const { t } = useI18n();
  const { theme, setTheme, resolvedTheme } = useTheme();
  return (
    <DropdownMenu>
      <Tooltip content={t("topbar.theme")}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={t("topbar.theme")}>
            {resolvedTheme === "dark" ? <Moon /> : <Sun />}
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent className="w-40">
        <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
          <DropdownMenuRadioItem value="light">
            <Sun /> {t("topbar.light")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <Moon /> {t("topbar.dark")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            <Monitor /> {t("topbar.system")}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu() {
  const { t, l, locale, setLocale } = useI18n();
  const { currentUser } = useReference();
  const demo = useDemoMode();
  const show = useDialogs((s) => s.show);
  if (!currentUser) return <div className="size-8" />;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="ms-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t("topbar.profile")}>
          <Avatar name={currentUser.name} hue={currentUser.avatarHue} size={28} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <Avatar name={currentUser.name} hue={currentUser.avatarHue} size={32} />
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[13px] font-medium">{l(currentUser.name)}</div>
            <div className="truncate text-[11.5px] text-muted-foreground">{currentUser.email}</div>
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t(`roles.${currentUser.role}`)}</DropdownMenuLabel>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Languages /> {t("topbar.language")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={locale} onValueChange={(v) => setLocale(v as "en" | "ar")}>
              <DropdownMenuRadioItem value="en">English</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="ar">العربية</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {canResetDemo(currentUser.role, demo) && (
          <DropdownMenuItem onSelect={() => show("reset")}>
            <RotateCcw /> {t("topbar.resetDemo")}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={async () => {
            if (api.API_MODE === "mock") return void toast(t("topbar.signOutDemo"));
            await api.logout();
            window.location.assign("/login");
          }}
        >
          <LogOut /> {t("topbar.signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
