import React from "react";
import { Group, useComputedColorScheme } from "@mantine/core";
import { MAIN_CONTENT_ID } from "@/components/ui/skip-to-main.tsx";
import AnnouncementBanners from "@/ee/announcement/components/announcement-banners.tsx";
import classes from "./auth.module.css";

type AuthLayoutProps = {
  children: React.ReactNode;
};

export function AuthLayout({ children }: AuthLayoutProps) {
  const colorScheme = useComputedColorScheme("light");
  const logoSrc =
    colorScheme === "dark"
      ? "/icons/wedoc-logo-light.png"
      : "/icons/wedoc-logo-dark.png";

  return (
    <>
      <AnnouncementBanners surface="public" />
      <Group justify="center" gap={8} className={classes.logo}>
        <img
          src={logoSrc}
          alt="WeDoc"
          height={86}
          style={{ width: "auto", userSelect: "none", display: "block" }}
        />
      </Group>
      <main id={MAIN_CONTENT_ID} tabIndex={-1}>{children}</main>
    </>
  );
}
