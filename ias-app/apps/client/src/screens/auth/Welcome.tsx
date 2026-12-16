import { Link } from 'react-router';
import { useBusiness } from '../../api/business';
import { motion } from 'motion/react';
import { ArrowRight, BellRing, ClipboardSignature, KeyRound, Snowflake } from 'lucide-react';
import { MembershipCard, buttonClasses } from '@ias/ui';
import { AuthLayout } from '../../components/AuthLayout';
import { IconTile } from '../../components/IconTile';
import { IntroSplash } from '../../components/IntroSplash';
import { useAppT } from '../../i18n';
import { usePageTitle } from '../../lib/title';

/** First screen: what the app does, sign in or create an account. */
export function WelcomeScreen() {
  const business = useBusiness();
  const t = useAppT();
  usePageTitle(null);
  const features = [
    { icon: <BellRing aria-hidden />, tone: 'ice' as const, title: t('welcome.feature.visits'), body: t('welcome.feature.visitsBody') },
    { icon: <Snowflake aria-hidden />, tone: 'mint' as const, title: t('welcome.feature.home'), body: t('welcome.feature.homeBody') },
    { icon: <ClipboardSignature aria-hidden />, tone: 'sunset' as const, title: t('welcome.feature.sign'), body: t('welcome.feature.signBody') },
  ];

  return (
    <AuthLayout wide>
      <IntroSplash />
      <div className="grid flex-1 items-center gap-10 py-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-16 lg:py-10">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          className="flex flex-col"
        >
          <div className="eyebrow mb-4 flex items-center gap-2.5 text-accent">
            <span aria-hidden className="h-px w-8 bg-[linear-gradient(90deg,var(--ias-primary),transparent)]" />
            {t('welcome.eyebrow')}
          </div>
          <h1 className="font-display text-[2.5rem] leading-[1.02] font-normal tracking-[-0.03em] text-fg sm:text-[3.25rem] lg:text-[3.75rem]">
            {t('welcome.title')}
          </h1>
          <p className="mt-4 max-w-xl text-[1.0625rem] leading-relaxed text-muted">{t('welcome.subtitle')}</p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link to="/sign-in" className={buttonClasses({ size: 'lg', className: 'sm:min-w-44' })}>
              {t('welcome.signIn')}
              <ArrowRight aria-hidden />
            </Link>
            <Link to="/register" className={buttonClasses({ size: 'lg', variant: 'outline', className: 'sm:min-w-44' })}>
              {t('welcome.register')}
            </Link>
          </div>
          {/* A demo API signs people in at once and sends nothing: never promise a code there. */}
          <p className="mt-4 flex items-center gap-2 text-caption text-subtle">
            <KeyRound aria-hidden className="size-4 text-primary" />
            {business.signInWithoutCode ? t('welcome.demoNote') : t('welcome.noPassword')}
          </p>

          <motion.ul
            initial="hidden"
            animate="show"
            variants={{ hidden: {}, show: { transition: { staggerChildren: 0.08, delayChildren: 0.35 } } }}
            className="mt-10 grid gap-4 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3"
          >
            {features.map((feature) => (
              <motion.li
                key={feature.title}
                variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.22, 1, 0.36, 1] } } }}
                className="flex gap-3.5 sm:flex-col lg:flex-row xl:flex-col"
              >
                <IconTile tone={feature.tone}>{feature.icon}</IconTile>
                <div className="min-w-0">
                  <h2 className="font-sans text-[0.9375rem] font-bold tracking-normal text-fg">{feature.title}</h2>
                  <p className="mt-0.5 text-sm leading-relaxed text-muted">{feature.body}</p>
                </div>
              </motion.li>
            ))}
          </motion.ul>
        </motion.div>

        <div aria-hidden className="relative mx-auto w-full max-w-[420px] [perspective:1200px]">
          <div className="absolute -inset-10 rounded-full bg-primary/12 blur-3xl" />
          <motion.div
            initial={{ opacity: 0, y: 28, rotateX: 14, rotateY: -10, rotate: -1 }}
            animate={{ opacity: 1, y: 0, rotateX: 6, rotateY: -8, rotate: -3 }}
            transition={{ duration: 0.8, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
            style={{ transformStyle: 'preserve-3d' }}
            className="relative"
          >
            {/* A sample card: no real (or invented) person on the public first screen. */}
            <MembershipCard
              plan="deep_freeze"
              status="active"
              memberName={t('welcome.cardName')}
              priceCents={business.deepFreezeMonthlyCents}
              className="relative"
            />
          </motion.div>
        </div>
      </div>
    </AuthLayout>
  );
}
