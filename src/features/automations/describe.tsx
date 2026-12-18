"use client";

import { CalendarCheck2, CalendarClock, Clock3, Megaphone, MessageSquareText, MoveRight, Tag, UserMinus, UserPlus, UserRound, CheckSquare, type LucideIcon } from "lucide-react";
import type { AutomationAction, AutomationActionType, AutomationCondition, AutomationTrigger, AutomationTriggerType } from "@/types";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";

export const TRIGGER_ICON: Record<AutomationTriggerType, LucideIcon> = {
  lead_created: UserPlus,
  lead_no_booking: Clock3,
  appointment_upcoming: CalendarClock,
  appointment_completed: CalendarCheck2,
  patient_inactive: UserMinus,
};

export const ACTION_ICON: Record<AutomationActionType, LucideIcon> = {
  assign_staff: UserRound,
  create_task: CheckSquare,
  send_message: MessageSquareText,
  add_tag: Tag,
  move_stage: MoveRight,
  add_to_campaign: Megaphone,
};

export const EVENT_TRIGGERS: AutomationTriggerType[] = ["lead_created", "appointment_completed"];
export const isEventTrigger = (t: AutomationTriggerType) => EVENT_TRIGGERS.includes(t);

/** Turns triggers, conditions and actions into readable sentences in the current language */
export function useDescribe() {
  const { t, l } = useI18n();
  const { staffById, serviceById, branchById } = useReference();

  const trigger = (tr: AutomationTrigger) => t(`automations.triggers.${tr.type}`, { hours: "hours" in tr ? tr.hours : "", days: "days" in tr ? tr.days : "" });

  const conditionValue = (c: AutomationCondition) => {
    switch (c.field) {
      case "source": return t(`sources.${c.value as "whatsapp"}`);
      case "branchId": return l(branchById.get(c.value)?.name) || c.value;
      case "serviceId": return l(serviceById.get(c.value)?.name) || c.value;
      case "priority": return t(`priority.${c.value as "low"}`);
      case "patientStatus": return t(`patientStatus.${c.value as "new"}`);
      case "tag": return c.value;
    }
  };
  const condition = (c: AutomationCondition) => `${t(`automations.fields.${c.field}`)} ${t(`automations.ops.${c.op}`)} ${conditionValue(c)}`;

  const action = (a: AutomationAction) => {
    switch (a.type) {
      case "assign_staff":
        return t("automations.actionText.assign_staff", { who: a.staffId === "round_robin" ? t("automations.roundRobin") : l(staffById.get(a.staffId)?.name) });
      case "create_task":
        return t("automations.actionText.create_task", { title: a.title.replaceAll("{name}", "…"), hours: a.dueInHours });
      case "send_message":
        return t("automations.actionText.send_message", { template: t(`automations.templates.${a.template}`), channel: t(`automations.channels.${a.channel}`) });
      case "add_tag":
        return t("automations.actionText.add_tag", { tag: a.tag });
      case "move_stage":
        return t("automations.actionText.move_stage", { stage: t(`stages.${a.stage}`) });
      case "add_to_campaign":
        return t("automations.actionText.add_to_campaign", { campaign: a.campaign });
    }
  };

  return { trigger, condition, conditionValue, action };
}
