"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import { CornerDownLeft, Search, UserRound, Users } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { NAV_ITEMS, isReady } from "@/lib/constants/navigation";
import { useI18n } from "@/i18n";
import { useGlobalSearch } from "@/hooks/queries";
import { useDialogs } from "@/stores/ui";
import { Avatar } from "@/components/ui/primitives";
import { Kbd } from "@/components/ui/display";
import { ChannelIcon, StageBadge } from "@/components/shared/domain";

function useDebounced<T>(value: T, ms = 160) {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

const groupCls = "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-subtle-foreground";
const itemCls = "flex h-9 cursor-default items-center gap-2.5 rounded-md px-2 text-[13px] data-[selected=true]:bg-accent";

export function CommandPalette() {
  const { t, l, fmt } = useI18n();
  const router = useRouter();
  const open = useDialogs((s) => s.open === "search");
  const close = useDialogs((s) => s.close);
  const [query, setQuery] = React.useState("");
  const debounced = useDebounced(query);
  const { data, isFetching } = useGlobalSearch(debounced);

  React.useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const go = (href: string) => {
    close();
    router.push(href);
  };

  const hasResults = !!data && (data.patients.length + data.leads.length + data.conversations.length > 0);
  const pages = NAV_ITEMS.filter((n) => !query || t(n.label).toLowerCase().includes(query.toLowerCase()));

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/30 data-[state=open]:animate-in dark:bg-black/60" />
        <DialogPrimitive.Content className="fixed left-1/2 top-[12vh] z-50 w-[calc(100vw-24px)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-popover shadow-pop outline-none data-[state=open]:animate-in">
          <DialogPrimitive.Title className="sr-only">{t("topbar.search")}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">{t("search.hint")}</DialogPrimitive.Description>
          <Command shouldFilter={false} loop>
            <div className="flex items-center gap-2 border-b border-border px-3.5">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <Command.Input value={query} onValueChange={setQuery} placeholder={t("search.placeholder")} className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-subtle-foreground" />
              {isFetching && <span className="text-[11.5px] text-subtle-foreground">{t("search.searching")}</span>}
            </div>
            <Command.List className="scrollbar-thin max-h-[min(60vh,440px)] overflow-y-auto p-1.5">
              {debounced && !isFetching && !hasResults && pages.length === 0 && (
                <div className="py-10 text-center text-[13px] text-muted-foreground">{t("search.empty", { q: debounced })}</div>
              )}

              {!!data?.patients.length && (
                <Command.Group heading={t("search.patients")} className={groupCls}>
                  {data.patients.map((p) => (
                    <Command.Item key={p.id} value={`p-${p.id}`} onSelect={() => go(`/patients/${p.id}`)} className={itemCls}>
                      <Avatar name={p.name} size={22} />
                      <span className="truncate font-medium">{l(p.name)}</span>
                      <span className="truncate text-[12px] text-muted-foreground" dir="ltr">{fmt.phone(p.phone)}</span>
                      <span className="ms-auto text-[11.5px] text-subtle-foreground tabular">{p.code}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {!!data?.leads.length && (
                <Command.Group heading={t("search.leads")} className={groupCls}>
                  {data.leads.map((ld) => (
                    <Command.Item key={ld.id} value={`l-${ld.id}`} onSelect={() => go(`/leads?lead=${ld.id}`)} className={itemCls}>
                      <span className="grid size-[22px] place-items-center rounded-full bg-muted text-muted-foreground">
                        <Users className="size-3" />
                      </span>
                      <span className="truncate font-medium">{l(ld.name)}</span>
                      <span className="truncate text-[12px] text-muted-foreground" dir="ltr">{fmt.phone(ld.phone)}</span>
                      <span className="ms-auto">
                        <StageBadge stage={ld.stage} />
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {!!data?.conversations.length && (
                <Command.Group heading={t("search.conversations")} className={groupCls}>
                  {data.conversations.map((c) => (
                    <Command.Item key={c.id} value={`c-${c.id}`} onSelect={() => go(`/inbox?c=${c.id}`)} className={itemCls}>
                      <ChannelIcon channel={c.channel} size={22} />
                      <span className="shrink-0 font-medium">{l(c.name)}</span>
                      <span className="truncate text-[12px] text-muted-foreground">{c.preview}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {pages.length > 0 && (
                <Command.Group heading={t("search.pages")} className={groupCls}>
                  {pages.map((n) => {
                    const Icon = n.icon;
                    return (
                      <Command.Item key={n.key} value={`nav-${n.key}`} onSelect={() => go(n.href)} className={itemCls}>
                        <span className="grid size-[22px] place-items-center rounded-md border border-border text-muted-foreground">
                          <Icon className="size-3.5" />
                        </span>
                        <span>{t(n.label)}</span>
                        {!isReady(n) && <span className="ms-auto text-[11px] text-subtle-foreground">{t("common.comingSoon")}</span>}
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              )}
            </Command.List>
            <div className="flex items-center gap-3 border-t border-border bg-muted/40 px-3.5 py-2 text-[11.5px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Kbd>
                  <CornerDownLeft className="size-3" />
                </Kbd>
                {t("search.pages")}
              </span>
              <span className="inline-flex items-center gap-1">
                <UserRound className="size-3.5" /> {t("search.hint")}
              </span>
              <span className="ms-auto">
                <Kbd>Esc</Kbd>
              </span>
            </div>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
