import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { SettingsCard, SettingsInput, SettingsRow, SettingsSection } from "@/components/settings";
import { useSettingsRowLayout } from "@/components/settings/row-density";
import { Button } from "@/components/ui/button";
import { FormTextInput } from "@/components/ui/form-field";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { confirmDialog } from "@/utils/confirm-dialog";
import {
  buildLaunchPatch,
  formatLaunchCommand,
  isLaunchCustomized,
  readLaunchDraft,
  validateLaunchDraft,
  type LaunchDraft,
  type LaunchDraftProblem,
} from "./launch-command";
import type { ProviderEntry } from "./provider-config";

const KEYS = "settings.providers.launch";
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * How the provider is launched. Config holds the override -- `command` with its arguments and
 * `env` -- for every session the provider starts; without one the provider runs its own launch.
 * The edit lives in a sheet, like the other multi-line settings.
 */
export function LaunchCommandSection({
  serverId,
  entry,
}: {
  serverId: string;
  entry: ProviderEntry;
}) {
  const { t } = useTranslation();
  const { config, patchConfig } = useDaemonConfig(serverId);
  const { refresh } = useProvidersSnapshot(serverId);
  const provider = entry.provider;
  const providerConfig = config?.providers?.[provider];
  const saved = useMemo(() => readLaunchDraft(providerConfig), [providerConfig]);
  const savedKey = JSON.stringify(saved);
  const customized = isLaunchCustomized(providerConfig);
  // A custom ACP provider is its command: config rejects it without one.
  const requiresCommand = providerConfig?.extends === "acp";

  const [edit, setEdit] = useState<{ key: string; draft: LaunchDraft } | null>(null);
  const [saving, setSaving] = useState(false);
  const [problems, setProblems] = useState<LaunchDraftProblem[]>([]);
  // The draft is the saved values until the user types; a save, or a value changed elsewhere, ends the edit.
  const draft = edit?.key === savedKey ? edit.draft : saved;
  const dirty = JSON.stringify(draft) !== savedKey;
  const update = useCallback(
    (patch: Partial<LaunchDraft>) => {
      setEdit({ key: savedKey, draft: { ...draft, ...patch } });
      // A problem clears once its field is edited; the next save judges it again.
      setProblems((current) =>
        current.filter((problem) =>
          problem === "commandRequired"
            ? !("command" in patch || "args" in patch)
            : !("env" in patch),
        ),
      );
    },
    [draft, savedKey],
  );

  const openEdit = useCallback(() => {
    setProblems([]);
    setEdit({ key: savedKey, draft: saved });
  }, [saved, savedKey]);
  const closeEdit = useCallback(() => {
    if (!saving) setEdit(null);
  }, [saving]);

  const save = useCallback(() => {
    const next = validateLaunchDraft(draft, { requiresCommand });
    if (next.length > 0) {
      setProblems(next);
      return;
    }
    setSaving(true);
    patchConfig(buildLaunchPatch(provider, draft))
      .then(() => {
        setEdit(null);
        // The new launch decides whether the provider can run.
        return refresh([provider]);
      })
      .catch((error: unknown) => {
        Alert.alert(t("settings.providers.updateErrorTitle"), errorMessage(error));
      })
      .finally(() => setSaving(false));
  }, [draft, patchConfig, provider, refresh, requiresCommand, t]);

  const reset = useCallback(() => {
    void confirmDialog({
      title: t(`${KEYS}.resetConfirmTitle`, { name: entry.label ?? provider }),
      message: t(`${KEYS}.resetConfirmMessage`),
      confirmLabel: t(`${KEYS}.reset`),
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed) return;
      return patchConfig({ providers: { [provider]: { command: null, env: null } } })
        .then(() => refresh([provider]))
        .catch((error: unknown) => {
          Alert.alert(t("settings.providers.updateErrorTitle"), errorMessage(error));
        });
    });
  }, [entry.label, patchConfig, provider, refresh, t]);

  // Editing before the config arrives would offer an empty draft over a stored override.
  if (!config) return null;

  const commandLine = providerConfig?.command?.length ? formatLaunchCommand(providerConfig.command) : null;
  const envNames = Object.keys(providerConfig?.env ?? {});
  const summary = [
    commandLine ?? t(`${KEYS}.default`),
    ...(envNames.length > 0 ? [`${t(`${KEYS}.env`)}: ${envNames.join(", ")}`] : []),
  ].join("\n");

  return (
    <SettingsSection
      title={t(`${KEYS}.title`)}
      info={t(`${KEYS}.info`)}
      testID="provider-launch-section"
    >
      <SettingsCard>
        <SettingsRow label={t(`${KEYS}.current`)} hint={summary} testID="provider-launch-summary" />
        <SettingsRow
          label={t(`${KEYS}.customize`)}
          hint={t(`${KEYS}.customizeHint`)}
          testID="provider-launch-row"
        >
          <View style={styles.actions}>
            {customized && !requiresCommand ? (
              <Button variant="outline" onPress={reset} testID="provider-launch-reset">
                {t(`${KEYS}.reset`)}
              </Button>
            ) : null}
            <Button variant="outline" onPress={openEdit} testID="provider-launch-edit">
              {t(`${KEYS}.edit`)}
            </Button>
          </View>
        </SettingsRow>
      </SettingsCard>
      {edit ? (
        <LaunchCommandSheet
          providerLabel={entry.label ?? provider}
          draft={draft}
          problems={problems}
          saving={saving}
          dirty={dirty}
          update={update}
          onClose={closeEdit}
          onSave={save}
        />
      ) : null}
    </SettingsSection>
  );
}

function LaunchCommandSheet({
  providerLabel,
  draft,
  problems,
  saving,
  dirty,
  update,
  onClose,
  onSave,
}: {
  providerLabel: string;
  draft: LaunchDraft;
  problems: LaunchDraftProblem[];
  saving: boolean;
  dirty: boolean;
  update: (patch: Partial<LaunchDraft>) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const row = useSettingsRowLayout().row;
  const header = useMemo<SheetHeader>(
    () => ({ title: t(`${KEYS}.sheetTitle`), subtitle: providerLabel }),
    [providerLabel, t],
  );
  return (
    <AdaptiveModalSheet
      header={header}
      visible
      onClose={onClose}
      testID="provider-launch-sheet"
      desktopMaxWidth={560}
    >
      <SettingsCard>
        <SettingsInput
          label={t(`${KEYS}.command`)}
          placeholder={t(`${KEYS}.commandPlaceholder`)}
          initialValue={draft.command}
          onChangeText={(command) => update({ command })}
          error={problems.includes("commandRequired") ? t(`${KEYS}.commandRequired`) : undefined}
          errorTestID="provider-launch-command-error"
          disabled={saving}
        />
        <SettingsInput
          label={t(`${KEYS}.args`)}
          hint={t(`${KEYS}.argsHint`)}
          placeholder={t(`${KEYS}.argsPlaceholder`)}
          initialValue={draft.args}
          onChangeText={(args) => update({ args })}
          disabled={saving}
        />
        <SettingsRow
          label={t(`${KEYS}.env`)}
          hint={t(`${KEYS}.envHint`)}
          error={problems.includes("envInvalid") ? t(`${KEYS}.envInvalid`) : undefined}
          errorTestID="provider-launch-env-error"
        />
        <View style={[row, styles.envRow]}>
          <FormTextInput
            initialValue={draft.env}
            onChangeText={(env) => update({ env })}
            multiline
            numberOfLines={4}
            textAlignVertical="top"
            accessibilityLabel={t(`${KEYS}.env`)}
            editable={!saving}
            invalid={problems.includes("envInvalid")}
            style={styles.envInput}
            testID="provider-launch-env"
          />
        </View>
      </SettingsCard>
      <View style={styles.sheetActions}>
        <Button variant="ghost" onPress={onClose} disabled={saving} testID="provider-launch-cancel">
          {t("common.actions.cancel")}
        </Button>
        <Button onPress={onSave} loading={saving} disabled={!dirty} testID="provider-launch-save">
          {t(`${KEYS}.save`)}
        </Button>
      </View>
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: theme.spacing[2],
  },
  // The field sits under its row with the same rails and bottom padding, as a column so it spans
  // the card: a row's child hugs its content instead.
  envRow: {
    flexDirection: "column",
    alignItems: "stretch",
    paddingTop: 0,
    minHeight: 0,
  },
  envInput: {
    minHeight: 112,
  },
  sheetActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: theme.spacing[2],
  },
}));
