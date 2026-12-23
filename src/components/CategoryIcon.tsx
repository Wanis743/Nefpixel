import {
  Box,
  CircuitBoard,
  Cpu,
  Fan,
  Grid2X2,
  HardDrive,
  Headset,
  Keyboard,
  Laptop,
  MemoryStick,
  Monitor,
  Mouse,
  PcCase,
  PlugZap,
  Wifi,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  pc: PcCase,
  laptop: Laptop,
  gpu: Cpu,
  monitor: Monitor,
  headset: Headset,
  keyboard: Keyboard,
  cpu: Cpu,
  motherboard: CircuitBoard,
  ram: MemoryStick,
  ssd: HardDrive,
  psu: PlugZap,
  case: Box,
  cooling: Fan,
  network: Wifi,
  mouse: Mouse,
  grid: Grid2X2,
};

export const CATEGORY_ICON_KEYS = Object.keys(ICONS);

export default function CategoryIcon({ name, ...props }: { name: string } & React.ComponentProps<LucideIcon>) {
  const Icon = ICONS[name] || Grid2X2;
  return <Icon {...props} />;
}
