import React, { useEffect, useRef } from "react";

export interface NeuralThinkingVisualizerProps {
  /** Whether the AI is actively thinking/working */
  active: boolean;
  /** Compact header badge or live thinking constellation inside chat */
  variant?: "badge" | "thinking";
  /** Color scheme for crisp contrast on Pro White / Pro Black glass */
  dark?: boolean;
  /** Canvas logical width in px */
  width?: number;
  /** Canvas logical height in px */
  height?: number;
}

interface Neuron {
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  radius: number;
  phase: number;
  driftSpeed: number;
  driftAmp: number;
  colorIndex: number;
  energy: number; // 0..1 excitation glow when hit by a signal
}

interface Axon {
  from: number;
  to: number;
  cpOffset: number; // subtle bezier curve offset
}

interface Impulse {
  axonIdx: number;
  t: number; // 0..1 travel progress
  speed: number;
  colorIndex: number;
  reverse: boolean;
  tail: number;
}

// Vibrant living bioluminescent spectrum
const NEURAL_PALETTE_LIGHT = [
  "#0284c7", // electric cyan-blue
  "#7c3aed", // vivid violet
  "#db2777", // luminous magenta
  "#059669", // emerald synapse
  "#ea580c", // warm solar amber
  "#2563eb", // cobalt pulse
  "#0891b2", // teal spark
];

const NEURAL_PALETTE_DARK = [
  "#38bdf8", // sky cyan
  "#a78bfa", // soft violet
  "#f472b6", // neon rose
  "#34d399", // emerald glow
  "#fbbf24", // warm gold
  "#60a5fa", // azure pulse
  "#22d3ee", // bright cyan
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function quadPoint(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t: number,
) {
  const inv = 1 - t;
  return {
    x: inv * inv * x0 + 2 * inv * t * cx + t * t * x1,
    y: inv * inv * y0 + 2 * inv * t * cy + t * t * y1,
  };
}

export function NeuralThinkingVisualizer({
  active,
  variant = "thinking",
  dark = false,
  width,
  height,
}: NeuralThinkingVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef(active);
  const darkRef = useRef(dark);

  activeRef.current = active;
  darkRef.current = dark;

  const logicalW = width ?? (variant === "badge" ? 34 : 112);
  const logicalH = height ?? (variant === "badge" ? 26 : 44);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(logicalW * dpr);
    canvas.height = Math.round(logicalH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Deterministic organic neuron constellation layout
    const neurons: Neuron[] = [];
    const axons: Axon[] = [];
    const impulses: Impulse[] = [];

    if (variant === "badge") {
      const coords = [
        [0.18, 0.52, 2.0],
        [0.38, 0.24, 1.8],
        [0.42, 0.78, 1.8],
        [0.58, 0.48, 2.3],
        [0.8, 0.28, 1.7],
        [0.82, 0.74, 1.8],
      ];
      coords.forEach(([nx, ny, r], idx) => {
        neurons.push({
          baseX: nx * logicalW,
          baseY: ny * logicalH,
          x: nx * logicalW,
          y: ny * logicalH,
          radius: r,
          phase: idx * 1.15,
          driftSpeed: 0.9 + (idx % 3) * 0.35,
          driftAmp: 1.1,
          colorIndex: idx % NEURAL_PALETTE_LIGHT.length,
          energy: idx % 2 === 0 ? 0.5 : 0.2,
        });
      });
      const links = [
        [0, 1],
        [0, 2],
        [0, 3],
        [1, 3],
        [2, 3],
        [1, 4],
        [3, 4],
        [3, 5],
        [2, 5],
        [4, 5],
      ];
      links.forEach(([from, to], idx) => {
        axons.push({ from, to, cpOffset: (idx % 2 === 0 ? 1 : -1) * 3.5 });
      });
    } else {
      // Compact miniature brain/synapse ribbon (16 neurons across 3 organic bands)
      const coords = [
        [0.08, 0.46, 2.1],
        [0.16, 0.22, 1.9],
        [0.19, 0.76, 2.0],
        [0.29, 0.48, 2.5],
        [0.36, 0.19, 1.8],
        [0.39, 0.8, 1.9],
        [0.49, 0.44, 2.7],
        [0.54, 0.74, 2.0],
        [0.58, 0.2, 2.0],
        [0.67, 0.52, 2.5],
        [0.74, 0.24, 1.9],
        [0.76, 0.8, 1.9],
        [0.85, 0.46, 2.3],
        [0.92, 0.28, 1.7],
        [0.92, 0.7, 1.8],
      ];
      coords.forEach(([nx, ny, r], idx) => {
        neurons.push({
          baseX: nx * logicalW,
          baseY: ny * logicalH,
          x: nx * logicalW,
          y: ny * logicalH,
          radius: r,
          phase: idx * 0.85,
          driftSpeed: 0.75 + (idx % 4) * 0.28,
          driftAmp: 1.65,
          colorIndex: idx % NEURAL_PALETTE_LIGHT.length,
          energy: 0.25,
        });
      });

      // Connect nearby neurons organically
      for (let i = 0; i < neurons.length; i++) {
        for (let j = i + 1; j < neurons.length; j++) {
          const dx = neurons[i].baseX - neurons[j].baseX;
          const dy = neurons[i].baseY - neurons[j].baseY;
          const dist = Math.hypot(dx, dy);
          if (dist < logicalW * 0.24) {
            axons.push({
              from: i,
              to: j,
              cpOffset: ((i + j) % 2 === 0 ? 1 : -1) * (3 + ((i * 7 + j) % 5)),
            });
          }
        }
      }
    }

    const spawnImpulse = (fromNeuron?: number, colorOverride?: number) => {
      if (axons.length === 0) return;
      let candidates = axons.map((a, idx) => ({ a, idx }));
      if (fromNeuron !== undefined) {
        const connected = candidates.filter(
          ({ a }) => a.from === fromNeuron || a.to === fromNeuron,
        );
        if (connected.length > 0) candidates = connected;
      }
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      const reverse =
        fromNeuron !== undefined
          ? chosen.a.to === fromNeuron
          : Math.random() > 0.5;
      impulses.push({
        axonIdx: chosen.idx,
        t: 0,
        speed:
          (variant === "badge" ? 0.022 : 0.017) + Math.random() * 0.018,
        colorIndex:
          colorOverride !== undefined
            ? colorOverride
            : Math.floor(Math.random() * NEURAL_PALETTE_LIGHT.length),
        reverse,
        tail: variant === "badge" ? 0.26 : 0.22,
      });
    };

    // Seed initial impulses so animation feels immediately alive
    const seedCount = variant === "badge" ? 3 : 7;
    for (let k = 0; k < seedCount; k++) {
      spawnImpulse(undefined, k % NEURAL_PALETTE_LIGHT.length);
      if (impulses[k]) impulses[k].t = Math.random();
    }

    let rafId = 0;
    let lastTime = performance.now();
    let spawnAccumulator = 0;

    const render = (now: number) => {
      const dt = Math.min((now - lastTime) / 16.6667, 2.5);
      lastTime = now;
      const tSec = now * 0.001;
      const isActive = activeRef.current;
      const isDark = darkRef.current;
      const palette = isDark ? NEURAL_PALETTE_DARK : NEURAL_PALETTE_LIGHT;

      ctx.clearRect(0, 0, logicalW, logicalH);

      // Gently animate neuron micro-drift and decay excitation energy
      for (let i = 0; i < neurons.length; i++) {
        const n = neurons[i];
        const speedMul = isActive ? 1.45 : 0.45;
        n.x = n.baseX + Math.sin(tSec * n.driftSpeed * speedMul + n.phase) * n.driftAmp;
        n.y = n.baseY + Math.cos(tSec * n.driftSpeed * 0.85 * speedMul + n.phase) * n.driftAmp;
        n.energy = Math.max(isActive ? 0.16 : 0.06, n.energy - 0.018 * dt);
      }

      // Compute axon control points
      const axonGeometry = axons.map((a) => {
        const n1 = neurons[a.from];
        const n2 = neurons[a.to];
        const mx = (n1.x + n2.x) * 0.5;
        const my = (n1.y + n2.y) * 0.5;
        const dx = n2.x - n1.x;
        const dy = n2.y - n1.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        return {
          x0: n1.x,
          y0: n1.y,
          cx: mx + nx * a.cpOffset,
          cy: my + ny * a.cpOffset,
          x1: n2.x,
          y1: n2.y,
        };
      });

      // Draw resting synaptic web
      ctx.lineWidth = variant === "badge" ? 0.85 : 0.9;
      for (let i = 0; i < axons.length; i++) {
        const g = axonGeometry[i];
        const a = axons[i];
        const edgeEnergy = Math.max(neurons[a.from].energy, neurons[a.to].energy);
        const baseAlpha = isActive
          ? (isDark ? 0.16 : 0.14) + edgeEnergy * 0.24
          : isDark
            ? 0.18
            : 0.16;

        ctx.beginPath();
        ctx.moveTo(g.x0, g.y0);
        ctx.quadraticCurveTo(g.cx, g.cy, g.x1, g.y1);
        ctx.strokeStyle = isActive
          ? hexToRgba(
              palette[(a.from + a.to + Math.floor(tSec * 0.8)) % palette.length],
              baseAlpha,
            )
          : isDark
            ? `rgba(255,255,255,${baseAlpha})`
            : `rgba(15,15,20,${baseAlpha})`;
        ctx.stroke();
      }

      // Spawn new neural sparks continuously when active (or occasional subtle pulse when idle)
      const targetImpulses = isActive
        ? variant === "badge"
          ? 5
          : 13
        : variant === "badge"
          ? 1
          : 3;
      spawnAccumulator += dt;
      const spawnInterval = isActive ? (variant === "badge" ? 9 : 4.5) : 34;
      if (spawnAccumulator >= spawnInterval && impulses.length < targetImpulses) {
        spawnAccumulator = 0;
        spawnImpulse();
      }

      // Update & draw traveling synaptic sparks
      ctx.save();
      if (isDark) {
        ctx.globalCompositeOperation = "lighter";
      }
      for (let i = impulses.length - 1; i >= 0; i--) {
        const imp = impulses[i];
        imp.t += imp.speed * (isActive ? 1.05 : 0.35) * dt;
        if (imp.t >= 1) {
          const axon = axons[imp.axonIdx];
          const destIdx = imp.reverse ? axon.from : axon.to;
          const dest = neurons[destIdx];
          if (dest) {
            dest.energy = 1;
            dest.colorIndex = imp.colorIndex;
            // Cascade firing when active!
            if (isActive && impulses.length < targetImpulses + 3 && Math.random() < 0.72) {
              const nextColor = (imp.colorIndex + 1 + Math.floor(Math.random() * 2)) % palette.length;
              spawnImpulse(destIdx, nextColor);
            }
          }
          impulses.splice(i, 1);
          continue;
        }

        const g = axonGeometry[imp.axonIdx];
        const headT = imp.reverse ? 1 - imp.t : imp.t;
        const tailRaw = Math.max(0, imp.t - imp.tail);
        const tailT = imp.reverse ? 1 - tailRaw : tailRaw;

        const head = quadPoint(g.x0, g.y0, g.cx, g.cy, g.x1, g.y1, headT);
        const tail = quadPoint(g.x0, g.y0, g.cx, g.cy, g.x1, g.y1, tailT);
        const col = isActive
          ? palette[imp.colorIndex % palette.length]
          : isDark
            ? "#e4e4e7"
            : "#27272a";

        // Luminous gradient spark trail
        const grad = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
        grad.addColorStop(0, hexToRgba(col, 0));
        grad.addColorStop(0.7, hexToRgba(col, isActive ? 0.75 : 0.25));
        grad.addColorStop(1, hexToRgba(col, isActive ? 1 : 0.45));

        ctx.beginPath();
        const midT = (headT + tailT) * 0.5;
        const mid = quadPoint(g.x0, g.y0, g.cx, g.cy, g.x1, g.y1, midT);
        ctx.moveTo(tail.x, tail.y);
        ctx.quadraticCurveTo(mid.x, mid.y, head.x, head.y);
        ctx.strokeStyle = grad;
        ctx.lineWidth = isActive ? (variant === "badge" ? 1.55 : 1.9) : 1.05;
        ctx.lineCap = "round";
        ctx.stroke();

        // Spark head core + soft aura
        const headRadius = isActive ? (variant === "badge" ? 1.45 : 1.85) : 1.0;
        const aura = ctx.createRadialGradient(
          head.x,
          head.y,
          0,
          head.x,
          head.y,
          headRadius * 3.1,
        );
        aura.addColorStop(0, hexToRgba(col, isActive ? 0.95 : 0.35));
        aura.addColorStop(0.45, hexToRgba(col, isActive ? 0.42 : 0.1));
        aura.addColorStop(1, hexToRgba(col, 0));

        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(head.x, head.y, headRadius * 3.1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Draw neurons with living multi-color halos
      for (let i = 0; i < neurons.length; i++) {
        const n = neurons[i];
        const col = isActive
          ? palette[(n.colorIndex + Math.floor(tSec * 0.55 + i * 0.2)) % palette.length]
          : isDark
            ? "#d4d4d8"
            : "#3f3f46";
        const pulse = 0.5 + 0.5 * Math.sin(tSec * (isActive ? 4.2 : 1.6) + n.phase);
        const r = n.radius * (0.85 + n.energy * 0.35 + pulse * 0.12);

        if (isActive && n.energy > 0.2) {
          // Soft expanding synapse halo
          const haloR = r * (2.6 + n.energy * 1.9);
          const halo = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, haloR);
          halo.addColorStop(0, hexToRgba(col, 0.55 * n.energy));
          halo.addColorStop(0.55, hexToRgba(col, 0.16 * n.energy));
          halo.addColorStop(1, hexToRgba(col, 0));
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(n.x, n.y, haloR, 0, Math.PI * 2);
          ctx.fill();
        }

        // Crisp neuron soma
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = isActive
          ? hexToRgba(col, 0.72 + n.energy * 0.28)
          : isDark
            ? `rgba(228,228,231,${0.32 + pulse * 0.28})`
            : `rgba(24,24,27,${0.3 + pulse * 0.26})`;
        ctx.fill();

        // Bright pinpoint specular nucleus when excited
        if (isActive && n.energy > 0.45) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, r * 0.44, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
          ctx.fill();
        }
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [logicalW, logicalH, variant]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: logicalW,
        height: logicalH,
        display: "block",
        flexShrink: 0,
        pointerEvents: "none",
      }}
      aria-hidden="true"
    />
  );
}
