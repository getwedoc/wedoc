import React, { useEffect, useState } from "react";
import { Button, Code, Group, Modal, Paper, Stack, Text } from "@mantine/core";
import { copyToClipboard, fetchLanInfo } from "@/features/wedoc/wedoc-api";

interface WedocLanModalProps {
  opened: boolean;
  onClose: () => void;
}

export function WedocLanModal({ opened, onClose }: WedocLanModalProps) {
  const [info, setInfo] = useState<{
    ip: string;
    port: number;
    url: string;
    qrDataUrl: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!opened) return;
    fetchLanInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, [opened]);

  const copyUrl = async () => {
    if (!info?.url) return;
    const ok = await copyToClipboard(info.url);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="Local Wi-Fi Collaboration"
      centered
      size="md"
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          Anyone connected to the same Wi-Fi network can open this WeDoc workspace in their browser and co-edit pages live with real-time cursors — no cloud or Docker required.
        </Text>

        {info ? (
          <Paper p="md" radius="md" withBorder>
            <Group align="center" gap="md" wrap="nowrap">
              <img
                src={info.qrDataUrl}
                alt="Scan QR code to open WeDoc on Wi-Fi"
                style={{
                  width: 140,
                  height: 140,
                  borderRadius: 8,
                  background: "#ffffff",
                  padding: 4,
                  flexShrink: 0,
                }}
              />
              <Stack gap="xs" style={{ flex: 1, minWidth: 0 }}>
                <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                  Same Wi-Fi Address
                </Text>
                <Code style={{ wordBreak: "break-all" }}>{info.url}</Code>
                <Button size="xs" onClick={copyUrl} fullWidth>
                  {copied ? "Copied Link" : "Copy Wi-Fi Link"}
                </Button>
              </Stack>
            </Group>
          </Paper>
        ) : (
          <Text size="sm" c="dimmed">
            Detecting local Wi-Fi network address...
          </Text>
        )}

        <Text size="xs" c="dimmed">
          Invite teammates from Settings → Members so they can sign in and edit together over your local network.
        </Text>
      </Stack>
    </Modal>
  );
}
