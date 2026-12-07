import classes from "@/components/settings/settings.module.css";
import { Text } from "@mantine/core";
import React from "react";

export default function AppVersion() {
  return (
    <div className={classes.text}>
      <Text
        size="xs"
        c="dimmed"
        component="a"
        href="https://github.com/getwedoc/wedoc/releases"
        target="_blank"
        rel="noopener noreferrer"
      >
        WeDoc v2.6.1 · Open Source (AGPL-3.0)
      </Text>
    </div>
  );
}
