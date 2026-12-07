import classes from "./switch-space.module.css";
import { useNavigate } from "react-router-dom";
import { SpaceSelect } from "./space-select";
import { getSpaceUrl } from "@/lib/config";
import { Badge, Box, Button, Divider, Group, Popover, Text, Tooltip } from "@mantine/core";
import {
  IconChevronDown,
  IconChevronUp,
  IconFolderFilled,
  IconWorld,
} from "@tabler/icons-react";
import { useDisclosure } from "@mantine/hooks";
import React from "react";
import { useTranslation } from "react-i18next";
import {
  FOLDER_COLOR_SWATCHES,
  getContrastText,
  useSpaceColor,
} from "@/features/space/space-color-store";

interface SwitchSpaceProps {
  spaceName: string;
  spaceSlug: string;
  spaceIcon?: string;
  isPublished?: boolean;
  isArchived?: boolean;
}

export function SwitchSpace({
  spaceName,
  spaceSlug,
  isPublished,
  isArchived,
}: SwitchSpaceProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [opened, { close, toggle }] = useDisclosure(false);
  const [folderColor, setFolderColor] = useSpaceColor(spaceSlug);
  const fgColor = getContrastText(folderColor);

  const handleSelect = (value: string) => {
    if (value) {
      navigate(getSpaceUrl(value));
      close();
    }
  };

  return (
    <Popover
      width={300}
      position="bottom"
      withArrow
      shadow="md"
      opened={opened}
      onChange={toggle}
      trapFocus
      returnFocus
    >
      <Popover.Target>
        <Button
          variant="filled"
          fullWidth
          justify="space-between"
          className="wedoc-folder-filled"
          style={{
            backgroundColor: folderColor,
            color: fgColor,
          }}
          rightSection={opened ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
          onClick={toggle}
        >
          <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
            <IconFolderFilled size={17} style={{ flexShrink: 0, color: fgColor }} />
            <Text
              className={classes.spaceName}
              size="sm"
              fw={600}
              lineClamp={1}
              style={{ color: fgColor }}
            >
              {spaceName}
            </Text>
          </Group>

          {isArchived && (
            <Badge
              size="xs"
              variant="outline"
              style={{ flexShrink: 0, color: fgColor, borderColor: fgColor }}
            >
              {t("Archived")}
            </Badge>
          )}

          {isPublished && (
            <Tooltip label={t("This space is public")}>
              <IconWorld
                size={14}
                aria-label={t("This space is public")}
                style={{ flexShrink: 0, color: fgColor }}
              />
            </Tooltip>
          )}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Box mb="xs">
          <Group justify="space-between" align="center" mb={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Folder Fill Color
            </Text>
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                cursor: "pointer",
              }}
            >
              <span>Custom</span>
              <input
                type="color"
                value={folderColor}
                onChange={(e) => setFolderColor(e.target.value)}
                style={{
                  width: 28,
                  height: 20,
                  border: "none",
                  background: "transparent",
                  cursor: "pointer",
                }}
              />
            </label>
          </Group>
          <Group gap={6} wrap="wrap">
            {FOLDER_COLOR_SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                className="wedoc-color-swatch"
                data-selected={folderColor.toLowerCase() === swatch.toLowerCase()}
                style={{ backgroundColor: swatch }}
                aria-label={`Set folder color ${swatch}`}
                onClick={() => setFolderColor(swatch)}
              />
            ))}
          </Group>
        </Box>
        <Divider my="xs" />
        <SpaceSelect
          label={spaceName}
          value={spaceSlug}
          onChange={(space) => handleSelect(space.slug)}
          width={300}
          opened={true}
          withinPortal={false}
        />
      </Popover.Dropdown>
    </Popover>
  );
}
