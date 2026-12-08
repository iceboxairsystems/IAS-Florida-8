/**
 * @ias/ui — IAS Florida design system.
 * Styles: import '@ias/ui/styles.css' from the app CSS (see docs/DESIGN.md).
 */

/* Providers & hooks */
export { UiProvider, type UiProviderProps } from './providers/UiProvider';
export {
  ThemeProvider,
  useTheme,
  applyTheme,
  THEMES,
  type Theme,
  type ThemeContextValue,
  type ThemeProviderProps,
} from './providers/ThemeProvider';
export {
  I18nProvider,
  useI18n,
  useT,
  useLanguage,
  type I18nContextValue,
  type I18nProviderProps,
} from './providers/I18nProvider';
export { useFormatters, createFormatters, type Formatters, type DateStyle } from './providers/useFormatters';

/* i18n */
export {
  defineDictionaries,
  createTranslator,
  interpolate,
  LOCALES,
  type Dictionary,
  type Dictionaries,
  type TFunction,
  type TranslateVars,
} from './i18n/translate';
export { uiStrings, type UiStringKey } from './i18n/strings';

/* Utilities */
export { cn } from './lib/cn';
export {
  useControllableState,
  useDebouncedValue,
  useEvent,
  useIsDesktop,
  useMediaQuery,
  useNow,
} from './lib/hooks';
export {
  BUSINESS_TIME_ZONE,
  zonedParts,
  calendarDate,
  addDays,
  weekDays,
  clockToMinutes,
  minutesToClock,
  formatClock,
  formatClockRange,
  isSameZonedDay,
  toDate,
  type DateLike,
  type ZonedParts,
} from './lib/datetime';
export {
  TONES,
  toneText,
  toneSoft,
  toneSolid,
  toneOutline,
  toneDot,
  tileClass,
  type Tone,
  type TileTone,
} from './lib/tones';
export { renderIcon, type IconLike } from './lib/icon';
export { getFocusable } from './lib/modal';
export { encodeQr, qrPath, type QrCode as QrCodeMatrix, type QrEcc } from './lib/qr';

/* Layout */
export { AppShell, type AppShellProps, type NavItem, type NavSection, type NavLinkRenderProps } from './components/AppShell';
export { PageHeader, type PageHeaderProps } from './components/PageHeader';
export { AuroraBackground, Divider, Kbd, Portal, Spinner, VisuallyHidden, type SpinnerProps } from './components/primitives';
export { Logo, LogoMark, type LogoProps, type LogoMarkProps } from './components/Logo';
export * from './brand';
export { LanguageToggle, ThemeToggle, type LanguageToggleProps, type ThemeToggleProps } from './components/Toggles';

/* Actions */
export {
  Button,
  ButtonLink,
  buttonClasses,
  type ButtonProps,
  type ButtonLinkProps,
  type ButtonVariant,
  type ButtonSize,
  type ButtonStyleOptions,
} from './components/Button';
export { IconButton, type IconButtonProps } from './components/IconButton';

/* Forms */
export { Field, controlClasses, useFieldIds, type FieldProps, type FieldIds } from './components/Field';
export { Input, Textarea, type InputProps, type TextareaProps } from './components/Input';
export { Select, type SelectProps, type SelectOption } from './components/Select';
export { Combobox, normalizeSearch, type ComboboxProps } from './components/Combobox';
export { Checkbox, type CheckboxProps } from './components/Checkbox';
export { Switch, type SwitchProps } from './components/Switch';
export {
  RadioCards,
  SegmentedControl,
  type RadioCardsProps,
  type RadioCardOption,
  type SegmentedControlProps,
  type SegmentOption,
} from './components/RadioCards';
export {
  DateInput,
  TimeWindowPicker,
  DEFAULT_ARRIVAL_WINDOWS,
  type DateInputProps,
  type TimeWindow,
  type TimeWindowPickerProps,
} from './components/DateInput';
export { SearchInput, type SearchInputProps } from './components/SearchInput';
export { SignaturePad, type SignaturePadHandle, type SignaturePadProps } from './components/SignaturePad';
export {
  PhotoPicker,
  usePhotoItems,
  type PhotoItem,
  type PhotoPickerProps,
  type PhotoSourceAdapter,
  type PhotoStatus,
} from './components/PhotoPicker';

/* Data display */
export {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
  type CardProps,
  type CardHeaderProps,
  type CardVariant,
} from './components/Card';
export { StatCard, Sparkline, type StatCardProps, type StatDelta } from './components/StatCard';
export { Badge, type BadgeProps } from './components/Badge';
export {
  StatusPill,
  STATUS_STYLES,
  getStatusStyle,
  getStatusTone,
  statusLabelKey,
  type StatusPillProps,
  type StatusKind,
  type StatusKinds,
} from './components/StatusPill';
export { Avatar, AvatarGroup, avatarColor, initials, type AvatarProps, type AvatarGroupProps, type AvatarColor } from './components/Avatar';
export { MoneyText, type MoneyTextProps, type MoneyTone } from './components/MoneyText';
export {
  PhoneLink,
  AddressLink,
  addressToString,
  mapsUrl,
  type PhoneLinkProps,
  type AddressLinkProps,
  type PostalAddress,
  type MapsProvider,
} from './components/Links';
export {
  DataTable,
  type DataTableProps,
  type DataTableColumn,
  type SortState,
  type SortDirection,
} from './components/DataTable';
export { List, ListItem, type ListProps, type ListItemProps } from './components/ListItem';
export { Timeline, JOB_EVENT_META, type TimelineItem, type TimelineProps } from './components/Timeline';
export { Stepper, type StepperProps, type StepperStep } from './components/Stepper';
export { InfiniteList, LoadMore, type InfiniteListProps, type LoadMoreProps } from './components/InfiniteList';
export {
  ScheduleGrid,
  layoutOverlaps,
  type ScheduleGridProps,
  type ScheduleJob,
  type ScheduleSlot,
  type ScheduleTechnician,
} from './components/ScheduleGrid';
export { MembershipCard, type MembershipCardProps } from './components/MembershipCard';
export { QrCode, type QrCodeProps } from './components/QrCode';
export {
  QrSticker,
  StickerPrintView,
  StickerSheet,
  type QrStickerData,
  type StickerPrintViewProps,
  type QrStickerProps,
  type StickerLayout,
  type StickerSheetProps,
} from './components/QrSticker';
export { EquipmentCard, EQUIPMENT_ICONS, type EquipmentCardProps } from './components/EquipmentCard';

/* Navigation */
export { Tabs, TabList, Tab, TabPanel, type TabsProps, type TabProps, type TabPanelProps } from './components/Tabs';

/* Feedback & overlays */
export { Dialog, ConfirmDialog, type DialogProps, type ConfirmDialogProps } from './components/Dialog';
export { Sheet, type SheetProps, type SheetSide } from './components/Sheet';
export { ToastProvider, useToast, type ToastApi, type ToastOptions, type ToastTone } from './components/Toast';
export { Tooltip, type TooltipProps } from './components/Tooltip';
export { Skeleton, SkeletonText, SkeletonRow, type SkeletonProps } from './components/Skeleton';
export { EmptyState, ErrorState, type EmptyStateProps, type ErrorStateProps } from './components/EmptyState';
