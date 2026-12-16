/**
 * In-memory stand-in for the Stripe SDK, for tests only (no network).
 * Implements the calls the payments and memberships modules make, honors
 * idempotency keys, and records every call for assertions.
 *
 *   const fake = new FakeStripe();
 *   setStripeForTests(fake.asStripe());
 */
import { Stripe } from '../../../lib/stripe';

export interface FakeCall {
  method: string;
  params: unknown;
  idempotencyKey: string | undefined;
}

type Opts = { idempotencyKey?: string } | undefined;

function clone<T>(value: T): T {
  return structuredClone(value);
}

function missing(kind: string, id: string): Stripe.errors.StripeInvalidRequestError {
  return new Stripe.errors.StripeInvalidRequestError({
    type: 'invalid_request_error',
    code: 'resource_missing',
    message: `No such ${kind}: '${id}'`,
    statusCode: 404,
  });
}

export class FakeStripe {
  readonly calls: FakeCall[] = [];
  readonly paymentIntents_ = new Map<string, Stripe.PaymentIntent>();
  readonly setupIntents_ = new Map<string, Stripe.SetupIntent>();
  readonly paymentMethods_ = new Map<string, Stripe.PaymentMethod>();
  readonly subscriptions_ = new Map<string, Stripe.Subscription>();
  readonly products_ = new Map<string, Stripe.Product>();
  readonly invoices_ = new Map<string, Stripe.Invoice>();
  private readonly cache = new Map<string, unknown>();
  private seq = 0;
  /** The next off-session confirmation is declined with this error. */
  declineNext: { code: string; message: string; declineCode?: string } | null = null;
  /** Errors to throw once from a method, e.g. failNext.set('subscriptions.create', err). */
  readonly failNext = new Map<string, Error>();

  asStripe(): Stripe {
    return this as unknown as Stripe;
  }

  reset(): void {
    this.calls.length = 0;
    this.paymentIntents_.clear();
    this.setupIntents_.clear();
    this.paymentMethods_.clear();
    this.subscriptions_.clear();
    this.products_.clear();
    this.invoices_.clear();
    this.cache.clear();
    this.failNext.clear();
    this.declineNext = null;
  }

  callsTo(method: string): FakeCall[] {
    return this.calls.filter((c) => c.method === method);
  }

  private id(prefix: string): string {
    this.seq += 1;
    return `${prefix}_fake${this.seq}`;
  }

  private now(): number {
    return Math.floor(Date.now() / 1000);
  }

  private call(method: string, params: unknown, opts?: Opts): void {
    this.calls.push({ method, params: clone(params), idempotencyKey: opts?.idempotencyKey });
    const error = this.failNext.get(method);
    if (error) {
      this.failNext.delete(method);
      throw error;
    }
  }

  private once<T>(method: string, opts: Opts, create: () => T): T {
    const key = opts?.idempotencyKey ? `${method}:${opts.idempotencyKey}` : null;
    if (key && this.cache.has(key)) return clone(this.cache.get(key) as T);
    const value = create();
    if (key) this.cache.set(key, clone(value));
    return clone(value);
  }

  // -------------------------------------------------------------------------
  // Test helpers
  // -------------------------------------------------------------------------

  addPaymentMethod(
    type: 'card' | 'us_bank_account' = 'card',
    overrides: { brand?: string; last4?: string; customer?: string } = {},
  ): Stripe.PaymentMethod {
    const pm = {
      id: this.id('pm'),
      object: 'payment_method',
      type,
      customer: overrides.customer ?? null,
      created: this.now(),
      livemode: false,
      metadata: {},
      billing_details: {},
      card:
        type === 'card'
          ? {
              brand: overrides.brand ?? 'visa',
              last4: overrides.last4 ?? '4242',
              exp_month: 12,
              exp_year: 2030,
            }
          : null,
      us_bank_account:
        type === 'us_bank_account'
          ? {
              bank_name: 'STRIPE TEST BANK',
              last4: overrides.last4 ?? '6789',
              account_type: 'checking',
            }
          : null,
    } as unknown as Stripe.PaymentMethod;
    this.paymentMethods_.set(pm.id, pm);
    return clone(pm);
  }

  /** Simulates the app confirming a SetupIntent with a new card/bank. */
  completeSetupIntent(
    id: string,
    pmId: string,
    status: Stripe.SetupIntent.Status = 'succeeded',
  ): Stripe.SetupIntent {
    const si = this.setupIntents_.get(id);
    if (!si) throw missing('setup_intent', id);
    si.status = status;
    si.payment_method = pmId;
    const pm = this.paymentMethods_.get(pmId);
    if (pm) pm.customer = typeof si.customer === 'string' ? si.customer : null;
    return clone(si);
  }

  /** Simulates the customer (or Stripe) moving a PaymentIntent along. */
  setIntent(id: string, patch: Partial<Stripe.PaymentIntent>): Stripe.PaymentIntent {
    const pi = this.paymentIntents_.get(id);
    if (!pi) throw missing('payment_intent', id);
    Object.assign(pi, patch);
    if (patch.status === 'succeeded') {
      pi.amount_received = pi.amount;
      pi.latest_charge ??= this.id('ch');
    }
    return clone(pi);
  }

  intent(id: string): Stripe.PaymentIntent {
    const pi = this.paymentIntents_.get(id);
    if (!pi) throw missing('payment_intent', id);
    return clone(pi);
  }

  lastIntent(): Stripe.PaymentIntent {
    const all = [...this.paymentIntents_.values()];
    const last = all[all.length - 1];
    if (!last) throw new Error('No payment intents');
    return clone(last);
  }

  /** A Stripe event envelope around `object`. */
  event<T extends Stripe.Event['type']>(
    type: T,
    object: unknown,
    options: { id?: string; created?: number } = {},
  ): Stripe.Event {
    return {
      id: options.id ?? this.id('evt'),
      object: 'event',
      api_version: '2025-10-29.clover',
      created: options.created ?? this.now(),
      livemode: false,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      type,
      data: { object },
    } as unknown as Stripe.Event;
  }

  /** A subscription invoice as Stripe sends it in invoice.* events. */
  subscriptionInvoice(
    subscriptionId: string,
    options: {
      amountPaid?: number;
      amountDue?: number;
      billingReason?: Stripe.Invoice.BillingReason;
      periodEnd?: number;
      paidAt?: number;
      paymentIntentId?: string;
      membershipId?: string;
    } = {},
  ): Stripe.Invoice {
    const id = this.id('in');
    const amountDue = options.amountDue ?? options.amountPaid ?? 4900;
    const invoice = {
      id,
      object: 'invoice',
      amount_paid: options.amountPaid ?? 0,
      amount_due: amountDue,
      attempt_count: 1,
      billing_reason: options.billingReason ?? 'subscription_cycle',
      status: options.amountPaid ? 'paid' : 'open',
      status_transitions: { paid_at: options.paidAt ?? (options.amountPaid ? this.now() : null) },
      parent: {
        type: 'subscription_details',
        quote_details: null,
        subscription_details: {
          subscription: subscriptionId,
          metadata: options.membershipId ? { membershipId: options.membershipId } : {},
        },
      },
      lines: {
        object: 'list',
        data: [
          { period: { start: this.now(), end: options.periodEnd ?? this.now() + 30 * 86400 } },
        ],
        has_more: false,
        url: '',
      },
      payments: options.paymentIntentId
        ? {
            object: 'list',
            data: [
              {
                status: 'paid',
                payment: { type: 'payment_intent', payment_intent: options.paymentIntentId },
              },
            ],
            has_more: false,
            url: '',
          }
        : undefined,
    } as unknown as Stripe.Invoice;
    this.invoices_.set(id, invoice);
    return clone(invoice);
  }

  // -------------------------------------------------------------------------
  // SDK surface
  // -------------------------------------------------------------------------

  customers = {
    create: async (params: Stripe.CustomerCreateParams, opts?: Opts) => {
      this.call('customers.create', params, opts);
      return this.once('customers.create', opts, () => ({
        id: this.id('cus'),
        object: 'customer',
        email: params.email ?? null,
        name: params.name ?? null,
        metadata: params.metadata ?? {},
      })) as unknown as Stripe.Customer;
    },
    del: async (id: string) => {
      this.call('customers.del', { id });
      return { id, object: 'customer', deleted: true } as unknown as Stripe.DeletedCustomer;
    },
  };

  paymentIntents = {
    create: async (params: Stripe.PaymentIntentCreateParams, opts?: Opts) => {
      this.call('paymentIntents.create', params, opts);
      const key = opts?.idempotencyKey ? `paymentIntents.create:${opts.idempotencyKey}` : null;
      if (key && this.cache.has(key)) {
        const cachedId = (this.cache.get(key) as Stripe.PaymentIntent).id;
        return clone(this.paymentIntents_.get(cachedId)!);
      }
      const pmId = typeof params.payment_method === 'string' ? params.payment_method : null;
      const pm = pmId ? this.paymentMethods_.get(pmId) : undefined;
      const pi = {
        id: this.id('pi'),
        object: 'payment_intent',
        amount: params.amount,
        amount_received: 0,
        currency: params.currency,
        customer: params.customer ?? null,
        description: params.description ?? null,
        metadata: params.metadata ?? {},
        payment_method: pmId,
        payment_method_types: params.payment_method_types ?? ['card'],
        status: pmId ? 'requires_confirmation' : 'requires_payment_method',
        client_secret: '',
        last_payment_error: null,
        latest_charge: null,
        created: this.now(),
        livemode: false,
      } as unknown as Stripe.PaymentIntent;
      pi.client_secret = `${pi.id}_secret_fake`;
      this.paymentIntents_.set(pi.id, pi);
      if (key) this.cache.set(key, clone(pi));
      if (params.confirm) {
        if (this.declineNext) {
          const decline = this.declineNext;
          this.declineNext = null;
          pi.status = 'requires_payment_method';
          pi.last_payment_error = {
            type: 'card_error',
            code: decline.code,
            message: decline.message,
          } as Stripe.PaymentIntent.LastPaymentError;
          throw new Stripe.errors.StripeCardError({
            type: 'card_error',
            code: decline.code,
            message: decline.message,
            statusCode: 402,
            payment_intent: clone(pi),
          });
        }
        if (pm?.type === 'us_bank_account') {
          pi.status = 'processing';
        } else {
          pi.status = 'succeeded';
          pi.amount_received = pi.amount;
          pi.latest_charge = this.id('ch');
        }
        if (key) this.cache.set(key, clone(pi));
      }
      return clone(pi);
    },
    retrieve: async (id: string) => {
      this.call('paymentIntents.retrieve', { id });
      const pi = this.paymentIntents_.get(id);
      if (!pi) throw missing('payment_intent', id);
      return clone(pi);
    },
    update: async (id: string, params: Stripe.PaymentIntentUpdateParams) => {
      this.call('paymentIntents.update', { id, ...params });
      const pi = this.paymentIntents_.get(id);
      if (!pi) throw missing('payment_intent', id);
      if (typeof params.payment_method === 'string') pi.payment_method = params.payment_method;
      return clone(pi);
    },
    cancel: async (id: string) => {
      this.call('paymentIntents.cancel', { id });
      const pi = this.paymentIntents_.get(id);
      if (!pi) throw missing('payment_intent', id);
      if (pi.status === 'succeeded' || pi.status === 'processing') {
        throw new Stripe.errors.StripeInvalidRequestError({
          type: 'invalid_request_error',
          code: 'payment_intent_unexpected_state',
          message: 'This PaymentIntent cannot be canceled',
          statusCode: 400,
        });
      }
      pi.status = 'canceled';
      return clone(pi);
    },
  };

  setupIntents = {
    create: async (params: Stripe.SetupIntentCreateParams, opts?: Opts) => {
      this.call('setupIntents.create', params, opts);
      const si = this.once('setupIntents.create', opts, () => {
        const id = this.id('seti');
        return {
          id,
          object: 'setup_intent',
          customer: params.customer ?? null,
          usage: params.usage ?? 'off_session',
          payment_method_types: params.payment_method_types ?? ['card'],
          metadata: params.metadata ?? {},
          status: 'requires_payment_method',
          payment_method: null,
          client_secret: `${id}_secret_fake`,
        } as unknown as Stripe.SetupIntent;
      });
      if (!this.setupIntents_.has(si.id)) this.setupIntents_.set(si.id, clone(si));
      return si;
    },
    retrieve: async (id: string) => {
      this.call('setupIntents.retrieve', { id });
      const si = this.setupIntents_.get(id);
      if (!si) throw missing('setup_intent', id);
      return clone(si);
    },
  };

  paymentMethods = {
    retrieve: async (id: string) => {
      this.call('paymentMethods.retrieve', { id });
      const pm = this.paymentMethods_.get(id);
      if (!pm) throw missing('payment_method', id);
      return clone(pm);
    },
    detach: async (id: string) => {
      this.call('paymentMethods.detach', { id });
      const pm = this.paymentMethods_.get(id);
      if (!pm) throw missing('payment_method', id);
      pm.customer = null;
      return clone(pm);
    },
  };

  refunds = {
    create: async (params: Stripe.RefundCreateParams, opts?: Opts) => {
      this.call('refunds.create', params, opts);
      return this.once('refunds.create', opts, () => ({
        id: this.id('re'),
        object: 'refund',
        amount: params.amount ?? 0,
        payment_intent: params.payment_intent ?? null,
        charge: params.charge ?? null,
        status: 'succeeded',
        metadata: params.metadata ?? {},
      })) as unknown as Stripe.Refund;
    },
  };

  products = {
    retrieve: async (id: string) => {
      this.call('products.retrieve', { id });
      const product = this.products_.get(id);
      if (!product) throw missing('product', id);
      return clone(product);
    },
    create: async (params: Stripe.ProductCreateParams, opts?: Opts) => {
      this.call('products.create', params, opts);
      const product = this.once('products.create', opts, () => ({
        id: params.id ?? this.id('prod'),
        object: 'product',
        name: params.name,
        active: true,
        metadata: params.metadata ?? {},
      })) as unknown as Stripe.Product;
      this.products_.set(product.id, clone(product));
      return product;
    },
  };

  subscriptions = {
    create: async (params: Stripe.SubscriptionCreateParams, opts?: Opts) => {
      this.call('subscriptions.create', params, opts);
      const sub = this.once('subscriptions.create', opts, () => {
        const end =
          params.trial_end && params.trial_end !== 'now'
            ? params.trial_end
            : this.now() + 30 * 86400;
        const item = params.items?.[0];
        const unitAmount = item?.price_data?.unit_amount ?? 4900;
        return {
          id: this.id('sub'),
          object: 'subscription',
          customer: params.customer,
          status: params.trial_end ? 'trialing' : 'active',
          created: this.now(),
          cancel_at_period_end: false,
          cancel_at: null,
          canceled_at: null,
          ended_at: null,
          default_payment_method: params.default_payment_method ?? null,
          trial_end: params.trial_end ?? null,
          metadata: params.metadata ?? {},
          items: {
            object: 'list',
            data: [
              {
                id: this.id('si'),
                current_period_start: this.now(),
                current_period_end: end,
                price: {
                  id: item?.price ?? this.id('price'),
                  unit_amount: unitAmount,
                  recurring: { interval: 'month' },
                },
              },
            ],
            has_more: false,
            url: '',
          },
        } as unknown as Stripe.Subscription;
      });
      if (!this.subscriptions_.has(sub.id)) this.subscriptions_.set(sub.id, clone(sub));
      return sub;
    },
    update: async (id: string, params: Stripe.SubscriptionUpdateParams) => {
      this.call('subscriptions.update', { id, ...params });
      const sub = this.subscriptions_.get(id);
      if (!sub) throw missing('subscription', id);
      if (params.cancel_at_period_end !== undefined)
        sub.cancel_at_period_end = params.cancel_at_period_end;
      if (typeof params.default_payment_method === 'string')
        sub.default_payment_method = params.default_payment_method;
      return clone(sub);
    },
    cancel: async (id: string, params?: Stripe.SubscriptionCancelParams) => {
      this.call('subscriptions.cancel', { id, ...(params ?? {}) });
      const sub = this.subscriptions_.get(id);
      if (!sub) throw missing('subscription', id);
      sub.status = 'canceled';
      sub.ended_at = this.now();
      sub.canceled_at = this.now();
      return clone(sub);
    },
    retrieve: async (id: string) => {
      this.call('subscriptions.retrieve', { id });
      const sub = this.subscriptions_.get(id);
      if (!sub) throw missing('subscription', id);
      return clone(sub);
    },
  };

  invoices = {
    retrieve: async (id: string, params?: Stripe.InvoiceRetrieveParams) => {
      this.call('invoices.retrieve', { id, ...(params ?? {}) });
      const invoice = this.invoices_.get(id);
      if (!invoice) throw missing('invoice', id);
      return clone(invoice);
    },
  };

  subscription(id: string): Stripe.Subscription {
    const sub = this.subscriptions_.get(id);
    if (!sub) throw missing('subscription', id);
    return clone(sub);
  }
}

/** Body + headers of a correctly signed webhook delivery. */
export function signedWebhook(
  event: Stripe.Event,
  secret: string,
): { payload: string; headers: Record<string, string> } {
  const payload = JSON.stringify(event);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  return {
    payload,
    headers: { 'stripe-signature': signature, 'content-type': 'application/json' },
  };
}
