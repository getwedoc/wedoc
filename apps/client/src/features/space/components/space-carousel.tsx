import { Text, Card, rem, Group, Button, Skeleton, Title } from "@mantine/core";
import {
  prefetchSpace,
  prefetchSpacesPage,
  useGetSpacesQuery,
} from "@/features/space/queries/space-query.ts";
import { getSpaceUrl } from "@/lib/config.ts";
import { Link } from "react-router-dom";
import classes from "./space-carousel.module.css";
import { formatMemberCount } from "@/lib";
import { useTranslation } from "react-i18next";
import { IconArrowRight, IconFolderFilled } from "@tabler/icons-react";
import CardCarousel from "@/components/ui/card-carousel";
import { getContrastText, useSpaceColor } from "@/features/space/space-color-store";

function ColoredSpaceCard({ space, t }: { space: any; t: any }) {
  const [fillColor] = useSpaceColor(space.slug);
  const fgColor = getContrastText(fillColor);
  return (
    <Card
      p="md"
      radius="md"
      component={Link}
      to={getSpaceUrl(space.slug)}
      onMouseEnter={() => prefetchSpace(space.slug, space.id)}
      className={`${classes.card} wedoc-folder-card wedoc-folder-filled`}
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
      </Group>

      <div>
        <Text fz="md" fw={700} mt="xs" className={classes.title} style={{ color: fgColor }}>
          {space.name}
        </Text>
        <Text size="xs" fw={600} mt={4} style={{ color: fgColor, opacity: 0.82 }}>
          {formatMemberCount(space.memberCount, t)}
        </Text>
      </div>
    </Card>
  );
}

function SpaceCardSkeleton() {
  return (
    <Card p="xs" radius="md" withBorder className={classes.card}>
      <Card.Section className={classes.cardSection} h={40} />
      <Skeleton circle height={38} width={38} mt={rem(-20)} />
      <Skeleton height={14} mt="xs" width="70%" radius="xl" />
      <Skeleton height={10} mt="md" width="40%" radius="xl" />
    </Card>
  );
}

export default function SpaceCarousel() {
  const { t } = useTranslation();
  const { data, isPending } = useGetSpacesQuery({ limit: 20 });

  if (isPending) {
    return (
      <>
        <Group justify="space-between" align="center" mb="md">
          <Title order={2} size="h6" fw={500}>
            {t("Spaces you belong to")}
          </Title>
        </Group>
        <CardCarousel ariaLabel={t("Spaces you belong to")}>
          {Array.from({ length: 4 }, (_, i) => (
            <SpaceCardSkeleton key={i} />
          ))}
        </CardCarousel>
      </>
    );
  }

  const cards = data?.items.map((space) => (
    <ColoredSpaceCard key={space.id} space={space} t={t} />
  ));

  return (
    <>
      <Group justify="space-between" align="center" mb="md">
        <Title order={2} size="h6" fw={500}>
          {t("Spaces you belong to")}
        </Title>
      </Group>

      <CardCarousel ariaLabel={t("Spaces you belong to")}>{cards}</CardCarousel>

      {data?.items && data.items.length > 1 && (
        <Group justify="flex-end" mt="lg">
          <Button
            component={Link}
            to="/spaces"
            variant="subtle"
            rightSection={<IconArrowRight size={16} />}
            size="sm"
            onMouseEnter={prefetchSpacesPage}
          >
            {t("View all spaces")}
          </Button>
        </Group>
      )}
    </>
  );
}
