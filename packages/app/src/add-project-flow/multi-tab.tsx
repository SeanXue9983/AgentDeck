import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import Check from "lucide-react-native/icons/check";
import Folder from "lucide-react-native/icons/folder";
import FolderPlus from "lucide-react-native/icons/folder-plus";
import Plus from "lucide-react-native/icons/plus";
import X from "lucide-react-native/icons/x";
import { FormTextInput } from "@/components/ui/form-field";
import { PressHighlight } from "@/components/ui/press-highlight";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import { settingsStyles } from "@/styles/settings";
import { shortenPath } from "@/utils/shorten-path";
import type { AddProjectActions } from "./use-add-project-actions";
import type { AddProjectFlowState, AddProjectHost } from "./model";
import { useDirectorySearch } from "./searches";
import { joinDirectoryPath, parentDirectory, pathBaseName } from "./options";
import type { AddProjectTabView } from "./tab-view";

const mutedIconColor = (theme: { colors: { foregroundMuted: string } }) => ({
  color: theme.colors.foregroundMuted,
});
const accentIconColor = (theme: { colors: { accent: string } }) => ({
  color: theme.colors.accent,
});
const ThemedFolder = withUnistyles(Folder, mutedIconColor);
const ThemedFolderPlus = withUnistyles(FolderPlus, mutedIconColor);
const ThemedX = withUnistyles(X, mutedIconColor);
const ThemedCheck = withUnistyles(Check, accentIconColor);
const ThemedPlus = withUnistyles(Plus, mutedIconColor);

export interface MultiTabView extends AddProjectTabView {
  folders: string[];
  /** The folder the project is anchored to; falls back to the first folder. */
  primaryFolder: string | null;
  picking: boolean;
}

export function useMultiTab(input: {
  state: AddProjectFlowState;
  host: AddProjectHost | null;
  actions: AddProjectActions;
  onClose: () => void;
}): MultiTabView {
  const { state, host, actions, onClose } = input;
  const { t } = useTranslation();
  const multi = state.multi;
  const canAddProject = host?.canAddProject === true;
  const ready = multi.folders.length >= 2;

  return useMemo<MultiTabView>(() => {
    const unavailable = canAddProject ? null : "Update the host to add projects";
    return {
      rows: [],
      activeIndex: 0,
      notice: null,
      unavailable,
      folders: multi.folders,
      primaryFolder: multi.primary,
      picking: multi.picking,
      primary: {
        label: t("addProjectFlow.createProject"),
        submit:
          !multi.picking && ready
            ? () => actions.addFoldersAsProject(multi.folders, multi.primary ?? undefined)
            : null,
      },
      secondary:
        !multi.picking && multi.folders.length > 0
          ? { label: t("addProjectFlow.cancel"), submit: onClose }
          : undefined,
    };
  }, [actions, canAddProject, multi.folders, multi.picking, multi.primary, onClose, ready, t]);
}

export function MultiTab({
  view,
  hostId,
  folders,
  primaryFolder,
  picking,
  cwd,
  showHidden,
  disabled,
  onOpenPicker,
  onClosePicker,
  onNavigate,
  onAddFolder,
  onAddCurrent,
  onRemoveFolder,
  onSetPrimaryFolder,
  onToggleShowHidden,
}: {
  view: MultiTabView;
  hostId: string | null;
  folders: string[];
  primaryFolder: string | null;
  picking: boolean;
  /** The directory the picker browses; `null` means the home root. */
  cwd: string | null;
  showHidden: boolean;
  disabled: boolean;
  /** Toggles the folder-picker dialog open/closed. */
  onOpenPicker: () => void;
  onClosePicker: () => void;
  /** Browses the picker inside the given directory (absolute or tilde path). */
  onNavigate: (dir: string | null) => void;
  /** Adds a specific directory as a source folder. */
  onAddFolder: (dir: string) => void;
  /** Adds the directory currently being browsed as a source folder. */
  onAddCurrent: () => void;
  onRemoveFolder: (folder: string) => void;
  onSetPrimaryFolder: (folder: string) => void;
  /** Toggles the picker's hidden-directory listing. */
  onToggleShowHidden: () => void;
}) {
  const { t } = useTranslation();
  const editable = !disabled && !view.unavailable;
  return (
    <View style={styles.body}>
      <Text style={styles.sectionLabel} testID="add-project-flow-multi-label">
        {t("addProjectFlow.sourceFolders")}
      </Text>
      <View style={[settingsStyles.card, styles.folderCard]}>
        {folders.map((folder) => (
          <FolderRow
            key={folder}
            path={folder}
            isPrimary={folder === primaryFolder}
            disabled={disabled}
            onSetPrimary={() => onSetPrimaryFolder(folder)}
            onRemove={() => onRemoveFolder(folder)}
          />
        ))}
        <PressHighlight
          accessibilityRole="button"
          onPress={onOpenPicker}
          disabled={disabled}
          style={styles.addRow}
          highlightStyle={styles.rowActive}
          testID="add-project-flow-multi-add"
        >
          <ThemedFolderPlus size={16} />
          <Text style={styles.addRowLabel}>{t("addProjectFlow.addFolder")}</Text>
        </PressHighlight>
      </View>
      {picking ? (
        <FolderPickerDialog
          hostId={hostId}
          folders={folders}
          cwd={cwd}
          showHidden={showHidden}
          disabled={disabled}
          onClose={onClosePicker}
          onNavigate={onNavigate}
          onAddFolder={onAddFolder}
          onConfirm={onAddCurrent}
          onToggleShowHidden={onToggleShowHidden}
        />
      ) : null}
    </View>
  );
}

/**
 * The folder-picker dialog: path bar with a jump action, a hidden-directories toggle, and
 * a directory list the user drills into level by level. Confirming adds the browsed
 * directory to the source folders.
 */
function FolderPickerDialog({
  hostId,
  folders,
  cwd,
  showHidden,
  disabled,
  onClose,
  onNavigate,
  onAddFolder,
  onConfirm,
  onToggleShowHidden,
}: {
  hostId: string | null;
  folders: string[];
  cwd: string | null;
  showHidden: boolean;
  disabled: boolean;
  onClose: () => void;
  onNavigate: (dir: string | null) => void;
  onAddFolder: (dir: string) => void;
  onConfirm: () => void;
  onToggleShowHidden: () => void;
}) {
  const { t } = useTranslation();
  const search = useDirectorySearch({
    hostId,
    query: "",
    enabled: true,
    cwd,
    includeHiddenDirs: showHidden,
  });

  const displayPath = cwd ?? "~";
  const [pathDraft, setPathDraft] = useState(displayPath);
  const inputRef = useRef<EditingTextInputHandle | null>(null);

  // Re-seed the path bar whenever the browsed directory changes (row click, jump, up).
  useEffect(() => {
    setPathDraft(displayPath);
  }, [displayPath]);

  const focusPathInput = () => inputRef.current?.focus();

  // Focus the path bar after every navigation so the focus never leaves the dismissible
  // sheet while the directory list swaps underneath it.
  useEffect(() => {
    inputRef.current?.focus();
  }, [cwd, showHidden]);

  // Home-root answers are absolute; cwd answers are relative to the browsed directory.
  const dirs = useMemo(() => {
    void folders;
    return search.items;
  }, [search.items]);

  const upTarget = cwd ? parentDirectory(cwd) : null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <PressHighlight
        onPress={onClose}
        disabled={disabled}
        style={styles.dialogBackdrop}
        testID="add-project-flow-picker-backdrop"
      />
      <View style={styles.dialogCard} testID="add-project-flow-picker">
        <View style={styles.dialogHeader}>
          <Text style={styles.dialogTitle}>{t("addProjectFlow.selectFolder")}</Text>
          <PressHighlight
            accessibilityRole="button"
            accessibilityLabel={t("addProjectFlow.cancel")}
            onPress={onClose}
            style={styles.dialogClose}
            highlightStyle={styles.rowActive}
            testID="add-project-flow-picker-close"
          >
            <ThemedX size={16} />
          </PressHighlight>
        </View>
        <View style={styles.pathRow}>
          <View style={styles.pathInputWrap}>
            <FormTextInput
              key={displayPath}
              ref={inputRef}
              initialValue={displayPath}
              onChangeText={setPathDraft}
              onSubmitEditing={
                disabled
                  ? undefined
                  : () => onNavigate(pathDraft.trim() || displayPath)
              }
              accessibilityLabel={t("addProjectFlow.location")}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!disabled}
              testID="add-project-flow-picker-path"
            />
          </View>
          <PressHighlight
            accessibilityRole="button"
            onPress={() => onNavigate(pathDraft.trim() || displayPath)}
            disabled={disabled}
            style={styles.jumpButton}
            highlightStyle={styles.rowActive}
            testID="add-project-flow-picker-jump"
          >
            <Text style={styles.jumpText}>{t("addProjectFlow.jump")}</Text>
          </PressHighlight>
          <PressHighlight
            accessibilityRole="button"
            accessibilityLabel={t("addProjectFlow.showHidden")}
            onPress={onToggleShowHidden}
            disabled={disabled}
            style={[styles.hiddenToggle, showHidden && styles.hiddenToggleActive]}
            highlightStyle={styles.rowActive}
            testID="add-project-flow-picker-show-hidden"
          >
            <Text
              style={[
                styles.hiddenToggleText,
                showHidden && styles.hiddenToggleTextActive,
              ]}
            >
              {t("addProjectFlow.showHidden")}
            </Text>
          </PressHighlight>
        </View>
        <View style={[settingsStyles.card, styles.dialogList]}>
          <ScrollView style={styles.dialogScroll}>
            {upTarget && upTarget !== cwd ? (
              <DialogDirRow
                label=".."
                subtitle={upTarget}
                alreadyAdded={false}
                disabled={disabled}
                focusPathInput={focusPathInput}
                onNavigate={() => onNavigate(upTarget)}
                onAdd={() => onAddFolder(upTarget)}
                showAdd={false}
              />
            ) : null}
            {search.items.map((item) => {
              const absolute = cwd ? joinDirectoryPath(cwd, item) : item;
              return (
                <DialogDirRow
                  key={absolute}
                  label={pathBaseName(absolute) || absolute}
                  subtitle={shortenPath(absolute)}
                  alreadyAdded={folders.includes(absolute)}
                  disabled={disabled}
                  focusPathInput={focusPathInput}
                  onNavigate={() => onNavigate(absolute)}
                  onAdd={() => onAddFolder(absolute)}
                  showAdd
                />
              );
            })}
            {search.error ? (
              <View style={styles.dialogNotice}>
                <Text style={styles.dialogNoticeText} numberOfLines={2}>
                  {search.error}
                </Text>
              </View>
            ) : null}
            {!search.error && !search.pending && search.items.length === 0 ? (
              <View style={styles.dialogNotice}>
                <Text style={styles.dialogNoticeText} numberOfLines={2}>
                  {search.pending ? "Searching..." : t("addProjectFlow.emptyDir")}
                </Text>
              </View>
            ) : null}
          </ScrollView>
        </View>
        <View style={styles.dialogFooter}>
          <PressHighlight
            accessibilityRole="button"
            onPress={onClose}
            disabled={disabled}
            style={styles.cancelButton}
            highlightStyle={styles.rowActive}
            testID="add-project-flow-picker-cancel"
          >
            <Text style={styles.cancelText}>{t("addProjectFlow.cancel")}</Text>
          </PressHighlight>
          <PressHighlight
            accessibilityRole="button"
            onPress={() => {
              onConfirm();
              onClose();
            }}
            disabled={disabled}
            style={styles.confirmButton}
            highlightStyle={styles.rowActive}
            testID="add-project-flow-picker-confirm"
          >
            <Text style={styles.confirmText}>{t("addProjectFlow.confirmSelect")}</Text>
          </PressHighlight>
        </View>
      </View>
    </View>
  );
}

function DialogDirRow({
  label,
  subtitle,
  alreadyAdded,
  disabled,
  focusPathInput,
  onNavigate,
  onAdd,
  showAdd,
}: {
  label: string;
  subtitle: string;
  alreadyAdded: boolean;
  disabled: boolean;
  /** Focuses the still-mounted path bar before the row list swaps. */
  focusPathInput: () => void;
  onNavigate: () => void;
  onAdd: () => void;
  showAdd: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.browseRow}>
      <PressHighlight
        accessibilityRole="button"
        accessibilityLabel={t("addProjectFlow.openFolderDir")}
        onPress={() => {
          // Move focus to the still-mounted path bar BEFORE the row list swaps, so focus
          // never jumps outside the dismissible sheet.
          focusPathInput();
          onNavigate();
        }}
        disabled={disabled}
        style={styles.browseRowBody}
        highlightStyle={styles.rowActive}
        testID={`add-project-flow-picker-open-${encodeURIComponent(subtitle)}`}
      >
        <ThemedFolder size={16} />
        <View style={styles.rowText}>
          <Text style={styles.folderTitle} numberOfLines={1}>
            {label}
          </Text>
          <Text style={styles.folderSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </PressHighlight>
      {alreadyAdded ? (
        <View style={styles.addedMark}>
          <ThemedCheck size={16} />
        </View>
      ) : showAdd ? (
        <PressHighlight
          accessibilityRole="button"
          accessibilityLabel={t("addProjectFlow.addToSources")}
          onPress={onAdd}
          disabled={disabled}
          style={styles.addOneButton}
          highlightStyle={styles.rowActive}
          testID={`add-project-flow-picker-add-one-${encodeURIComponent(subtitle)}`}
        >
          <ThemedPlus size={16} />
        </PressHighlight>
      ) : null}
    </View>
  );
}

function FolderRow({
  path,
  isPrimary,
  disabled,
  onSetPrimary,
  onRemove,
}: {
  path: string;
  isPrimary: boolean;
  disabled: boolean;
  onSetPrimary: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.folderRow}>
      <View style={styles.iconSlot}>
        <ThemedFolder size={16} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.folderTitle} numberOfLines={1}>
          {pathBaseName(path)}
        </Text>
        <Text style={styles.folderSubtitle} numberOfLines={1}>
          {shortenPath(path)}
        </Text>
      </View>
      {isPrimary ? (
        <View
          style={styles.primaryBadge}
          testID={`add-project-flow-multi-primary-${encodeURIComponent(path)}`}
        >
          <Text style={styles.primaryBadgeText}>{t("addProjectFlow.primary")}</Text>
        </View>
      ) : (
        <PressHighlight
          accessibilityRole="button"
          accessibilityLabel={t("addProjectFlow.setAsPrimary")}
          onPress={onSetPrimary}
          disabled={disabled}
          style={styles.setPrimaryButton}
          highlightStyle={styles.rowActive}
          testID={`add-project-flow-multi-set-primary-${encodeURIComponent(path)}`}
        >
          <Text style={styles.setPrimaryText}>{t("addProjectFlow.setAsPrimary")}</Text>
        </PressHighlight>
      )}
      <PressHighlight
        accessibilityRole="button"
        accessibilityLabel={t("addProjectFlow.removeFolder")}
        onPress={onRemove}
        disabled={disabled}
        style={styles.removeButton}
        highlightStyle={styles.rowActive}
        testID={`add-project-flow-multi-remove-${encodeURIComponent(path)}`}
      >
        <ThemedX size={16} />
      </PressHighlight>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: {
    flex: 1,
    minHeight: 0,
    gap: theme.spacing[3],
  },
  sectionLabel: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  folderCard: {
    flexShrink: 1,
    minHeight: 0,
  },
  folderRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: theme.spacing[3] * 2 + 18 + 16,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
    gap: theme.spacing[3],
  },
  rowActive: {
    backgroundColor: theme.colors.surface2,
  },
  iconSlot: {
    width: 16,
    alignItems: "center",
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  folderTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    lineHeight: 18,
  },
  folderSubtitle: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: 16,
  },
  primaryBadge: {
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1,
    borderColor: theme.colors.surface3,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
  },
  primaryBadgeText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  setPrimaryButton: {
    borderRadius: theme.borderRadius.sm,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
  },
  setPrimaryText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  removeButton: {
    borderRadius: theme.borderRadius.sm,
    padding: theme.spacing[1],
  },
  addRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
  },
  addRowLabel: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  dialogBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    zIndex: 10,
  },
  dialogCard: {
    position: "absolute",
    left: theme.spacing[4],
    right: theme.spacing[4],
    top: theme.spacing[4],
    bottom: theme.spacing[4],
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.surface3,
    backgroundColor: theme.colors.surface0,
    padding: theme.spacing[4],
    gap: theme.spacing[3],
    zIndex: 11,
    elevation: 8,
  },
  dialogHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  dialogTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.lg,
    fontWeight: "600",
  },
  dialogClose: {
    borderRadius: theme.borderRadius.sm,
    padding: theme.spacing[1],
  },
  pathRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  pathInputWrap: {
    flex: 1,
    minWidth: 0,
  },
  jumpButton: {
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1,
    borderColor: theme.colors.surface3,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
  },
  jumpText: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
  },
  hiddenToggle: {
    borderRadius: theme.borderRadius.sm,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[2],
  },
  hiddenToggleActive: {
    backgroundColor: theme.colors.surface2,
  },
  hiddenToggleText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  hiddenToggleTextActive: {
    color: theme.colors.accent,
  },
  dialogList: {
    flex: 1,
    minHeight: 0,
    padding: 0,
    overflow: "hidden",
  },
  dialogScroll: {
    flex: 1,
    minHeight: 0,
  },
  dialogNotice: {
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
  },
  dialogNoticeText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  dialogFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: theme.spacing[3],
  },
  cancelButton: {
    borderRadius: theme.borderRadius.sm,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[2],
  },
  cancelText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  confirmButton: {
    borderRadius: theme.borderRadius.sm,
    backgroundColor: theme.colors.accent,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[2],
  },
  confirmText: {
    color: theme.colors.surface0,
    fontSize: theme.fontSize.base,
    fontWeight: "600",
  },
  browseRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: theme.spacing[3] * 2 + 18,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[2],
    gap: theme.spacing[3],
  },
  browseRowBody: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
  },
  addedMark: {
    width: 16,
    alignItems: "center",
  },
  addOneButton: {
    borderRadius: theme.borderRadius.sm,
    padding: theme.spacing[1],
  },
}));
