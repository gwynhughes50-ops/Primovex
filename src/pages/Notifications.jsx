// src/pages/Notifications.jsx
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Checkbox } from "@/components/ui/checkbox";
import PageHeader from "@/components/common/PageHeader";
import SectionCard from "@/components/common/SectionCard";
import StatusBadge from "@/components/common/StatusBadge";
import NotificationItem from "@/components/notifications/NotificationItem";

import { Icons } from "@/config/medtrakIcons";
import useNotifications from "@/hooks/useNotifications";
import { keptByClearAll, normalizeNotification } from "@/services/notificationCentreService";
import { openNotification as openNotificationItem } from "@/messaging/openNotification";
import { isTauriRuntime } from "@/release/updateService";
import { isDesktopAlertsEnabled, setDesktopAlertsEnabled } from "@/desktop/alerts/alertRules";

const tabs = [
  { key: "active", label: "Active" },
  { key: "snoozed", label: "Snoozed" },
  { key: "completed", label: "Completed" },
  { key: "settings", label: "Settings" },
];

export default function Notifications() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user?.uid || null;
  const [activeTab, setActiveTab] = useState("active");
  // The corner pop-up only exists in the desktop app.
  const showDesktopAlertsToggle = isTauriRuntime();
  const [confirmClear, setConfirmClear] = useState(false);
  const [desktopAlertsOn, setDesktopAlertsOn] = useState(() => (uid ? isDesktopAlertsEnabled(uid) : true));

  const {
    rows,
    unreadCount,
    markRead,
    clearAll,
    loading,
    summary,
    snooze,
    complete,
  } = useNotifications(uid);

  const canShow = !!uid;
  const visibleRows = useMemo(() => {
    if (activeTab === "snoozed") return summary?.snoozed || [];
    if (activeTab === "completed") return summary?.completed || [];
    return summary?.active || [];
  }, [activeTab, summary]);

  const counts = summary?.counts || { critical: 0, high: 0, routine: 0, info: 0, total: 0 };
  const clearable = (rows || []).filter((row) => !keptByClearAll(row)).length;

  const openNotification = (notification) => {
    openNotificationItem(normalizeNotification(notification), navigate);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Icons.notifications}
        eyebrow="Operations Centre"
        title="Inbox"
        description="Your personal Primovex work queue. Snooze items when they are not for now; complete them when they are done."
        actions={
          <div className="flex flex-wrap gap-2">
            <StatusBadge status="info">Unread: {unreadCount || 0}</StatusBadge>
            {confirmClear ? (
              <>
                <span className="self-center text-sm text-slate-200">Delete {clearable} for good? Unread urgent ones are kept.</span>
                <Button variant="outline" className="rounded-full border-rose-400/50 bg-rose-500/10 text-rose-100 hover:bg-rose-500/20" onClick={async () => { await clearAll(); setConfirmClear(false); }}>Yes, delete</Button>
                <Button variant="outline" className="rounded-full border-slate-700/70 bg-slate-950/40 text-slate-200 hover:bg-slate-800" onClick={() => setConfirmClear(false)}>Cancel</Button>
              </>
            ) : (
              <Button
                variant="outline"
                className="rounded-full border-slate-700/70 bg-slate-950/40 text-slate-200 hover:bg-slate-800"
                onClick={() => setConfirmClear(true)}
                disabled={!canShow || clearable === 0}
              >
                <Icons.trash className="mr-2 h-4 w-4" />
                Clear all
              </Button>
            )}
          </div>
        }
      />

      <section className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-rose-100">
          <p className="text-xs font-semibold uppercase tracking-wide text-rose-200/80">Critical</p>
          <p className="mt-1 text-3xl font-black">{counts.critical || 0}</p>
        </div>
        <div className="rounded-2xl border border-orange-400/30 bg-orange-500/10 p-4 text-orange-100">
          <p className="text-xs font-semibold uppercase tracking-wide text-orange-200/80">High</p>
          <p className="mt-1 text-3xl font-black">{counts.high || 0}</p>
        </div>
        <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 p-4 text-amber-100">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-200/80">Routine</p>
          <p className="mt-1 text-3xl font-black">{counts.routine || 0}</p>
        </div>
        <div className="rounded-2xl border border-sky-400/30 bg-sky-500/10 p-4 text-sky-100">
          <p className="text-xs font-semibold uppercase tracking-wide text-sky-200/80">Info</p>
          <p className="mt-1 text-3xl font-black">{counts.info || 0}</p>
        </div>
      </section>

      <div className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
              activeTab === tab.key
                ? "bg-teal-400 text-slate-950"
                : "bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "settings" ? (
        <SectionCard title="Notification Settings" description="How Primovex gets your attention. It does not send email.">
          <div className="space-y-4">
            {showDesktopAlertsToggle && (
              <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-800/70 bg-slate-950/40 p-4">
                <div>
                  <div className="font-semibold text-slate-50">Corner pop-up on this computer</div>
                  <div className="mt-0.5 text-xs text-slate-400">
                    A small window in the bottom-right corner for fridge and compliance alerts, new notifications, and anything of yours that is overdue, due soon or running out.
                    It shows for 15 seconds, then again every hour (weekdays, 8am to 6pm) until you snooze or dismiss it. It only ever shows counts.
                    Turning it off turns off the fridge and compliance pop-ups too.
                  </div>
                </div>
                <Checkbox
                  checked={desktopAlertsOn}
                  onCheckedChange={(v) => {
                    setDesktopAlertsOn(!!v);
                    if (uid) setDesktopAlertsEnabled(uid, !!v);
                  }}
                  disabled={!canShow}
                />
              </div>
            )}
            <div className="rounded-xl border border-slate-800/70 bg-slate-950/40 p-4 text-sm text-slate-300">
              Alerts on your phone are switched on in Primovex on the phone, under your profile in <strong>Phone alerts</strong>.
            </div>
          </div>
        </SectionCard>
      ) : (
        <SectionCard
          title={activeTab === "snoozed" ? "Snoozed items" : activeTab === "completed" ? "Completed items" : "Active priorities"}
          description={activeTab === "active" ? "Items needing attention now. Snoozed items are hidden until they wake up." : undefined}
        >
          <Separator className="mb-4 bg-slate-800/70" />

          {!canShow && (
            <div className="flex h-40 items-center justify-center rounded-xl border border-slate-800/70 bg-slate-950/40 text-slate-400">
              Sign in to view your inbox.
            </div>
          )}

          {canShow && loading && (
            <div className="flex h-40 items-center justify-center rounded-xl border border-slate-800/70 bg-slate-950/40 text-slate-400">
              Loading inbox…
            </div>
          )}

          {canShow && !loading && visibleRows.length === 0 && (
            <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-slate-800/70 bg-slate-950/40 text-slate-400">
              Nothing here.
            </div>
          )}

          {canShow && !loading && visibleRows.length > 0 && (
            <div className="space-y-3">
              {visibleRows.map((n) => (
                <NotificationItem
                  key={n.id}
                  notification={n}
                  onOpen={openNotification}
                  onComplete={(item) => complete(item.id)}
                  onSnooze={(item, option) => snooze(item.id, option)}
                />
              ))}
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
