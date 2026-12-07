import { Text, SimpleGrid, Card, Group, Box, Button, Title, Badge } from "@mantine/core";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { getSpaceUrl } from "@/lib/config";
import { prefetchSpace } from "@/features/space/queries/space-query";
import { useFavoritesQuery } from "@/features/favorite/queries/favorite-query";
import StarButton from "@/features/favorite/components/star-button";
import { IconChevronDown, IconFolderFilled } from "@tabler/icons-react";
import spaceClasses from "../space-grid.module.css";
import { getContrastText, useSpaceColor } from "@/features/space/space-color-store";

function FavoriteColoredSpaceCard({ fav, t }: { fav: any; t: any }) {
  const [fillColor] = useSpaceColor(fav.space!.slug);
  const fgColor = getContrastText(fillColor);
  return (
    <Card
      p="md"
      radius="md"
      component={Link}
      to={getSpaceUrl(fav.space!.slug)}
      onMouseEnter={() => prefetchSpace(fav.space!.slug, fav.space!.id)}
      className={`${spaceClasses.card} wedoc-folder-card wedoc-folder-filled`}
      style={{
        backgroundColor: fillColor,
        color: fgColor,
        minHeight: 112,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <Group justify="space-between" align="center">
        <IconFolderFilled size={24} style={{ color: fgColor }} />
        <div data-favorited="true">
          <StarButton
            type="space"
            spaceId={fav.space!.id}
            name={fav.space!.name}
            size={16}
          />
        </div>
      </Group>
      <Group gap="xs" wrap="nowrap" mt="xs">
        <Text fz="md" fw={700} className={spaceClasses.title} style={{ color: fgColor }}>
          {fav.space!.name}
        </Text>
        {fav.space!.archivedAt && (
          <Badge
            size="xs"
            variant="outline"
            style={{ flexShrink: 0, color: fgColor, borderColor: fgColor }}
          >
            {t("Archived")}
          </Badge>
        )}
      </Group>
    </Card>
  );
}

const INITIAL_COUNT = 8;

export default function FavoriteSpacesGrid() {
  const { t } = useTranslation();
  const { data } = useFavoritesQuery("space");
  const [expanded, setExpanded] = useState(false);

  const allSpaces = (data?.pages.flatMap((p) => p.items) ?? [])
    .filter((fav) => fav.space)
    .sort((a, b) => a.space!.name.localeCompare(b.space!.name));

  if (allSpaces.length === 0) return null;

  const visibleSpaces = expanded
    ? allSpaces
    : allSpaces.slice(0, INITIAL_COUNT);

  return (
    <Box mb="xl">
      <Title order={2} size="h6" fw={500} mb="md">
        {t("Favorite spaces")}
      </Title>

      <SimpleGrid cols={{ base: 1, xs: 2, sm: 4 }}>
        {visibleSpaces.map((fav) => (
          <FavoriteColoredSpaceCard key={fav.id} fav={fav} t={t} />
        ))}
      </SimpleGrid>

      {!expanded && allSpaces.length > INITIAL_COUNT && (
        <Group justify="center" mt="sm">
          <Button
            variant="subtle"
            size="xs"
            rightSection={<IconChevronDown size={14} />}
            onClick={() => setExpanded(true)}
          >
            {t("Show more")}
          </Button>
        </Group>
      )}
    </Box>
  );
}
