import "../Settings.css";
import type { UserSettings } from "@jetward/core";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useFriendCount } from "../../data/friends.ts";
import { usePassports } from "../../data/passports.ts";
import { type PushStatus, pushStatus } from "../../data/push.ts";
import { useShareLinkList } from "../../data/share-links.ts";
import { onSignOut } from "../../data/sign-out.ts";
import { selectOnline, useStore } from "../../data/store.ts";
import { refreshMe, updateSettings, useMe, useSettings } from "../../lib/me.ts";
import type { SettingsSection } from "../../lib/routes.ts";
import { showToast } from "../../lib/toast.ts";
import { usePushVersion } from "../../lib/ui.ts";
import { DETAIL_KINDS, useAirportDetail } from "../../map/airport-detail.ts";
import { AirportDetailSwitches } from "../../shell/MapButtons.tsx";
import { Page } from "../../shell/Page.tsx";
import { Group, Row } from "../../ui/Field.tsx";
import {
  IconBell,
  IconBookOpen,
  IconInfo,
  IconKeyRound,
  IconLink,
  IconRefreshCcw,
  IconRuler,
  IconShield,
  IconSmartphone,
  IconSun,
  IconTowerControl,
  IconUsers,
} from "../../ui/icons.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { countryName } from "../where/country-names.ts";
import { AccountSection } from "./AccountSection.tsx";
import { AlertsSection } from "./AlertsSection.tsx";
import { DataSection } from "./DataSection.tsx";
import { DevicesSection } from "./DevicesSection.tsx";
import { FriendSection } from "./FriendSection.tsx";
import { FriendsSection } from "./FriendsSection.tsx";
import { HomeAirportSection } from "./HomeAirportSection.tsx";
import { PasskeyNudge, PasskeysSection } from "./PasskeysSection.tsx";
import { PassportsSection } from "./PassportsSection.tsx";
import { ProfileDisc } from "./ProfileDisc.tsx";
import { SelectRow } from "./SelectRow.tsx";
import { ShareLinksSection } from "./ShareLinksSection.tsx";

type Change = (patch: Partial<UserSettings>) => Promise<void>;

const TITLES: Record<SettingsSection, string> = {
  notifications: "Notifications",
  display: "Display",
  map: "Map detail",
  units: "Units",
  passports: "Passports",
  friends: "Friends",
  "share-links": "Share links",
  devices: "Devices",
  passkeys: "Passkeys",
  account: "Account",
  data: "Your data",
};

const BACK = { label: "Back to Settings", fallback: "/settings" };

const THEME_LABEL: Record<UserSettings["theme"], string> = {
  system: "Match device",
  light: "Light",
  dark: "Dark",
};
const DISTANCE_SHORT: Record<UserSettings["distance"], string> = { km: "km", mi: "mi", nm: "NM" };
const SPEED_SHORT: Record<UserSettings["speed"], string> = { kmh: "km/h", kt: "kt", mph: "mph" };
const ALTITUDE_SHORT: Record<UserSettings["altitude"], string> = { m: "m", ft: "ft" };
const PUSH_SHORT: Record<PushStatus, string> = {
  on: "On",
  off: "Off",
  default: "Not set up",
  denied: "Blocked",
  needs_install: "Needs Home Screen",
  unsupported: "Not on this browser",
};

/**
 * Settings: a short list of topics, like the system Settings app. The profile
 * card on top opens Account; every other row opens a page of its own under `/settings/<topic>`.
 * Every setting the single long page had is still here, one tap further down.
 */
export function Settings({
  section,
  friendId,
}: {
  section?: SettingsSection;
  friendId?: string;
} = {}) {
  const settings = useSettings();
  const online = useStore(selectOnline);

  useEffect(() => {
    void refreshMe();
  }, []);

  async function change(patch: Partial<UserSettings>) {
    if (!(await updateSettings(patch))) {
      showToast(
        online ? "Couldn't save that. Try again." : "Changing settings needs a connection.",
      );
    }
  }

  if (friendId !== undefined) {
    // One friend: Back goes to the Friends list; the page names the friend itself.
    return (
      <Page
        key={friendId}
        title="Friends"
        back={{ label: "Back to Friends", fallback: "/settings/friends" }}
        titleHidden
      >
        <FriendSection id={friendId} />
      </Page>
    );
  }
  if (!section) return <SettingsHome settings={settings} />;
  return (
    // A new page per topic, so each one starts scrolled to the top.
    // Account names itself with the big initial and the name, so its title is for screen readers.
    <Page key={section} title={TITLES[section]} back={BACK} titleHidden={section === "account"}>
      <SectionBody section={section} settings={settings} change={change} />
    </Page>
  );
}

/* ---- The list ---- */

/** Where the list was scrolled to when a topic opened, so Back returns to the same spot. */
let homeTop = 0;
onSignOut(() => {
  homeTop = 0;
});

function SettingsHome({ settings }: { settings: UserSettings }) {
  const me = useMe();
  const { passports } = usePassports();
  const { prefs } = useAirportDetail();
  const shared = useShareLinkList().links;
  const friendCount = useFriendCount();
  const version = usePushVersion();
  const [push, setPush] = useState<PushStatus | null>(null);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void pushStatus().then(setPush);
  }, [version]);

  useLayoutEffect(() => {
    const scroller = top.current?.closest(".pg");
    if (scroller && homeTop > 0) scroller.scrollTop = homeTop;
  }, []);

  function remember() {
    homeTop = top.current?.closest(".pg")?.scrollTop ?? 0;
  }

  const detailOn = DETAIL_KINDS.filter((k) => prefs[k]).length;
  const detailValue =
    detailOn === DETAIL_KINDS.length ? "All on" : detailOn === 0 ? "Off" : `${detailOn} on`;
  const passportValue =
    passports.length === 0
      ? "None"
      : passports.length === 1
        ? countryName(passports[0] ?? "")
        : `${passports.length} passports`;
  const pushOff = push != null && push !== "on" && push !== "unsupported";
  const versionText = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";

  return (
    <Page title="Settings">
      <div ref={top} class="st-home" onClickCapture={remember}>
        <a href="/settings/account" class="st-profile">
          <ProfileDisc me={me} size="md" />
          <span class="st-profile__text">
            <span class="st-profile__name">{me ? me.firstName : "Loading…"}</span>
            {me ? (
              <span class="t-subhead t-ink2 st-profile__meta">
                {me.role === "owner" ? "Owner" : "Member"}
                {me.email ? ` · ${me.email}` : ""}
              </span>
            ) : null}
          </span>
          <span class="vh">, open account settings</span>
        </a>

        {me?.suggestSecondPasskey ? <PasskeyNudge /> : null}

        <Group
          level={2}
          title="Friends"
          footer="Friends see your upcoming and recent flights. Share links are for people without the app."
        >
          <NavRow
            href="/settings/friends"
            tile="green"
            icon={<IconUsers size={18} />}
            label="Friends"
            value={friendCount !== undefined ? <span class="tnum">{friendCount}</span> : undefined}
          />
          <NavRow
            href="/settings/share-links"
            tile="purple"
            icon={<IconLink size={18} />}
            label="Share links"
            value={
              shared && shared.length > 0 ? <span class="tnum">{shared.length} on</span> : undefined
            }
          />
        </Group>

        <Group>
          <NavRow
            href="/settings/notifications"
            tile="red"
            icon={<IconBell size={18} />}
            label="Notifications"
            value={push ? PUSH_SHORT[push] : undefined}
            warn={pushOff}
          />
          <NavRow
            href="/settings/devices"
            tile="teal"
            icon={<IconSmartphone size={18} />}
            label="Devices"
          />
        </Group>

        <Group>
          <NavRow
            href="/settings/display"
            tile="blue"
            icon={<IconSun size={18} />}
            label="Display"
            value={THEME_LABEL[settings.theme]}
          />
          <NavRow
            href="/settings/map"
            tile="green"
            icon={<IconTowerControl size={18} />}
            label="Map detail"
            value={detailValue}
          />
          <NavRow
            href="/settings/units"
            tile="orange"
            icon={<IconRuler size={18} />}
            label="Units"
            value={`${DISTANCE_SHORT[settings.distance]} · ${SPEED_SHORT[settings.speed]} · ${ALTITUDE_SHORT[settings.altitude]}`}
          />
        </Group>

        <Group>
          <NavRow
            href="/settings/passports"
            tile="indigo"
            icon={<IconBookOpen size={18} />}
            label="Passports"
            value={passportValue}
          />
          <NavRow
            href="/settings/passkeys"
            tile="gray"
            icon={<IconKeyRound size={18} />}
            label="Passkeys"
            value={me ? <span class="tnum">{me.passkeys.length}</span> : undefined}
          />
        </Group>

        <Group>
          <NavRow
            href="/settings/data"
            tile="gray"
            icon={<IconRefreshCcw size={18} />}
            label="Your data"
            value="Import, export"
          />
        </Group>

        <Group>
          <NavRow
            href="/data-sources"
            tile="gray"
            icon={<IconInfo size={18} />}
            label="Data sources"
          />
          {me?.role === "owner" ? (
            <NavRow href="/admin" tile="purple" icon={<IconShield size={18} />} label="Admin" />
          ) : null}
        </Group>

        <p class="st-version t-foot">
          Jetward <span class="tnum">{versionText}</span>
        </p>
      </div>
    </Page>
  );
}

type Tile = "red" | "orange" | "green" | "blue" | "indigo" | "teal" | "purple" | "gray";

/** One topic on the list: a colour tile with a white glyph, the name, a short summary, ›. */
function NavRow({
  href,
  tile,
  icon,
  label,
  value,
  warn = false,
}: {
  href: string;
  tile: Tile;
  icon: ComponentChildren;
  label: string;
  value?: ComponentChildren;
  warn?: boolean;
}) {
  return (
    <Row
      href={href}
      class={warn ? "st-nav st-nav--warn" : "st-nav"}
      icon={<span class={`st-tile st-tile--${tile}`}>{icon}</span>}
      label={label}
      value={value}
    />
  );
}

/* ---- The topic pages ---- */

function SectionBody({
  section,
  settings,
  change,
}: {
  section: SettingsSection;
  settings: UserSettings;
  change: Change;
}) {
  switch (section) {
    case "notifications":
      return <AlertsSection settings={settings} change={change} />;
    case "devices":
      return <DevicesSection />;
    case "display":
      return <DisplaySection settings={settings} change={change} />;
    case "map":
      return (
        <Group
          level={2}
          title="Airport detail"
          footer="Also under the tower button on the map once you zoom in. Saved on this device only. Your gate shows only on a flight's own page."
        >
          <AirportDetailSwitches all={false} />
        </Group>
      );
    case "units":
      return <UnitsSection settings={settings} change={change} />;
    case "passports":
      return (
        <>
          <PassportsSection />
          <HomeAirportSection settings={settings} change={change} />
        </>
      );
    case "friends":
      return <FriendsSection settings={settings} change={change} />;
    case "share-links":
      return <ShareLinksSection />;
    case "passkeys":
      return <PasskeysSection />;
    case "account":
      return <AccountSection />;
    case "data":
      return <DataSection />;
  }
}

function DisplaySection({ settings, change }: { settings: UserSettings; change: Change }) {
  const me = useMe();
  return (
    <>
      <Group level={2} title="Appearance">
        <SegRow label="Theme">
          {(id) => (
            <Segmented
              label="Appearance"
              labelledBy={id}
              value={settings.theme}
              options={[
                { value: "system", label: "Match device" },
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
              ]}
              onChange={(theme) => void change({ theme })}
            />
          )}
        </SegRow>
      </Group>
      <Group
        level={2}
        title="Times"
        footer={
          me?.homeTz
            ? `Your time zone is ${me.homeTz.replaceAll("_", " ")}. All times are 24 hour.`
            : "All times are 24 hour. We pick up your time zone from this device."
        }
      >
        <SegRow label="Show times in">
          {(id) => (
            <Segmented
              label="Times"
              labelledBy={id}
              value={settings.timeMode}
              options={[
                { value: "airport", label: "Airport" },
                { value: "mine", label: "Mine" },
                { value: "both", label: "Both" },
              ]}
              onChange={(timeMode) => void change({ timeMode })}
            />
          )}
        </SegRow>
      </Group>
    </>
  );
}

function UnitsSection({ settings, change }: { settings: UserSettings; change: Change }) {
  return (
    <Group level={2} title="Measure in">
      <SelectRow
        label="Distance"
        value={settings.distance}
        options={[
          { value: "km", label: "Kilometres" },
          { value: "mi", label: "Miles" },
          { value: "nm", label: "Nautical miles" },
        ]}
        onChange={(distance) => void change({ distance })}
      />
      <SelectRow
        label="Speed"
        value={settings.speed}
        options={[
          { value: "kmh", label: "km/h" },
          { value: "kt", label: "Knots" },
          { value: "mph", label: "mph" },
        ]}
        onChange={(speed) => void change({ speed })}
      />
      <SelectRow
        label="Altitude"
        value={settings.altitude}
        options={[
          { value: "m", label: "Metres" },
          { value: "ft", label: "Feet" },
        ]}
        onChange={(altitude) => void change({ altitude })}
      />
    </Group>
  );
}

/** A row holding a segmented control under its own label. */
function SegRow({
  label,
  children,
}: {
  label: string;
  children: (labelId: string) => ComponentChildren;
}) {
  const id = useId();
  return (
    <div class="st-seg">
      <span id={id} class="st-seg__label t-subhead">
        {label}
      </span>
      {children(id)}
    </div>
  );
}
