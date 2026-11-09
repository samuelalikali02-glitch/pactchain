
import React, {
  useCallback,
  useEffect,
  useMemo,
  useState
} from 'react';

import { supabase } from './supabaseClient';
import './Marketplace.css';

const CATEGORIES = [
  'Development',
  'Design',
  'Writing',
  'Engineering',
  'AI & Data',
  'Marketing',
  'Video & Animation',
  'Business',
  'Other'
];

const EMPTY_FORM = {
  title: '',
  description: '',
  category: 'Development',
  price: '',
  currency: 'USD',
  delivery_days: '7',
  tags: ''
};

function formatPrice(price, currency) {
  const amount = Number(price);

  if (!Number.isFinite(amount)) {
    return `${price} ${currency}`;
  }

  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 2
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency || 'USD'}`;
  }
}

function getInitial(name) {
  return (name || 'P')
    .trim()
    .charAt(0)
    .toUpperCase();
}

export default function Marketplace() {
  const [user, setUser] = useState(null);
  const [listings, setListings] = useState([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [requestingId, setRequestingId] = useState('');

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const [requestMessages, setRequestMessages] = useState({});

  // ==========================================
  // LOAD MARKETPLACE
  // ==========================================

  const loadMarketplace = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const [
        { data: authData, error: authError },
        { data, error: listingError }
      ] = await Promise.all([
        supabase.auth.getUser(),

        supabase
          .from('marketplace_listings')
          .select(`
            id,
            seller_id,
            title,
            description,
            category,
            price,
            currency,
            delivery_days,
            tags,
            created_at
          `)
          .eq('is_active', true)
          .order('created_at', {
            ascending: false
          })
      ]);

      if (authError) throw authError;
      if (listingError) throw listingError;

      const currentUser = authData?.user || null;

      setUser(currentUser);

      const rows = data || [];

      const sellerIds = [
        ...new Set(
          rows
            .map(item => item.seller_id)
            .filter(Boolean)
        )
      ];

      let profilesById = {};

      if (sellerIds.length > 0) {
        const {
          data: profiles,
          error: profileError
        } = await supabase
          .from('profiles')
          .select('id, display_name, avatar_url')
          .in('id', sellerIds);

        if (!profileError && profiles) {
          profilesById = Object.fromEntries(
            profiles.map(profile => [
              profile.id,
              profile
            ])
          );
        } else if (profileError) {
          console.warn(
            'Seller profile information unavailable:',
            profileError.message
          );
        }
      }

      setListings(
        rows.map(item => ({
          ...item,
          seller: profilesById[item.seller_id] || null
        }))
      );

    } catch (loadError) {
      console.error(
        'Marketplace loading failed:',
        loadError
      );

      setError(
        loadError?.message ||
        'Could not load marketplace services.'
      );

    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMarketplace();
  }, [loadMarketplace]);

  // ==========================================
  // FILTER LISTINGS
  // ==========================================

  const filteredListings = useMemo(() => {
    const query = search.trim().toLowerCase();

    return listings.filter(item => {
      const matchesCategory =
        category === 'All' ||
        item.category === category;

      const searchable = [
        item.title,
        item.description,
        item.category,
        ...(Array.isArray(item.tags) ? item.tags : [])
      ]
        .join(' ')
        .toLowerCase();

      return (
        matchesCategory &&
        (!query || searchable.includes(query))
      );
    });
  }, [listings, search, category]);

  const categoriesWithCounts = useMemo(() => {
    return CATEGORIES.map(item => ({
      name: item,
      count: listings.filter(
        listing => listing.category === item
      ).length
    }));
  }, [listings]);

  const uniqueSellers = useMemo(() => {
    return new Set(
      listings.map(item => item.seller_id)
    ).size;
  }, [listings]);

  // ==========================================
  // FORM HANDLING
  // ==========================================

  function updateForm(field, value) {
    setForm(previous => ({
      ...previous,
      [field]: value
    }));
  }

  // ==========================================
  // PUBLISH SERVICE
  // ==========================================

  async function publishService(event) {
    event.preventDefault();

    setError('');
    setNotice('');

    if (!user) {
      setError(
        'Please sign in before publishing a service.'
      );
      return;
    }

    const price = Number(form.price);
    const deliveryDays = Number(form.delivery_days);

    if (
      !form.title.trim() ||
      form.title.trim().length < 5
    ) {
      setError(
        'Your service title must contain at least 5 characters.'
      );
      return;
    }

    if (
      !form.description.trim() ||
      form.description.trim().length < 30
    ) {
      setError(
        'Your description must contain at least 30 characters.'
      );
      return;
    }

    if (!Number.isFinite(price) || price <= 0) {
      setError(
        'Enter a valid price greater than zero.'
      );
      return;
    }

    if (
      !Number.isInteger(deliveryDays) ||
      deliveryDays < 1 ||
      deliveryDays > 365
    ) {
      setError(
        'Delivery time must be between 1 and 365 days.'
      );
      return;
    }

    const tags = form.tags
      .split(',')
      .map(tag => tag.trim())
      .filter(Boolean)
      .slice(0, 8);

    setSaving(true);

    try {
      const { error: insertError } = await supabase
        .from('marketplace_listings')
        .insert({
          seller_id: user.id,
          title: form.title.trim(),
          description: form.description.trim(),
          category: form.category,
          price,
          currency: form.currency,
          delivery_days: deliveryDays,
          tags,
          is_active: true
        });

      if (insertError) throw insertError;

      setForm(EMPTY_FORM);
      setShowCreateForm(false);

      setNotice(
        'Your service has been published successfully.'
      );

      await loadMarketplace();

    } catch (publishError) {
      console.error(
        'Service publishing failed:',
        publishError
      );

      setError(
        publishError?.message ||
        'Could not publish your service.'
      );

    } finally {
      setSaving(false);
    }
  }

  // ==========================================
  // SEND HIRING REQUEST
  // ==========================================

  async function requestService(listing) {
    setError('');
    setNotice('');

    if (!user) {
      setError(
        'Please sign in before sending a hiring request.'
      );
      return;
    }

    if (listing.seller_id === user.id) {
      setError(
        'You cannot hire yourself for your own service.'
      );
      return;
    }

    const message = (
      requestMessages[listing.id] || ''
    ).trim();

    if (message.length < 10) {
      setError(
        'Your project brief must contain at least 10 characters.'
      );
      return;
    }

    setRequestingId(listing.id);

    try {
      const { error: requestError } = await supabase
        .from('marketplace_orders')
        .insert({
          listing_id: listing.id,
          buyer_id: user.id,
          seller_id: listing.seller_id,
          message,
          status: 'requested'
        });

      if (requestError) throw requestError;

      setRequestMessages(previous => ({
        ...previous,
        [listing.id]: ''
      }));

      setNotice(
        'Your hiring request was sent successfully. No payment has been taken.'
      );

    } catch (requestError) {
      console.error(
        'Hiring request failed:',
        requestError
      );

      setError(
        requestError?.message ||
        'Could not send your hiring request.'
      );

    } finally {
      setRequestingId('');
    }
  }

  // ==========================================
  // USER INTERFACE
  // ==========================================

  return (
    <div className="pc-marketplace">

      {/* PAGE HEADER */}

      <section className="pc-marketplace-header">

        <div className="pc-marketplace-header-content">

          <div className="pc-marketplace-breadcrumb">
            WORKSPACE <span>/</span> MARKETPLACE
          </div>

          <h1>
            Find the right talent.
            <span> Get work done.</span>
          </h1>

          <p>
            Discover skilled professionals, explore services
            and bring your next project to life.
          </p>

        </div>

        <button
          type="button"
          className="pc-marketplace-publish"
          onClick={() => {
            setError('');
            setNotice('');
            setShowCreateForm(value => !value);
          }}
        >
          {showCreateForm ? 'Close form' : '+ Publish a service'}
        </button>

      </section>

      {/* NOTIFICATIONS */}

      {error && (
        <div
          className="pc-marketplace-alert pc-marketplace-error"
          role="alert"
        >
          <span>!</span>
          {error}
        </div>
      )}

      {notice && (
        <div
          className="pc-marketplace-alert pc-marketplace-success"
          role="status"
        >
          <span>✓</span>
          {notice}
        </div>
      )}

      {/* STATISTICS */}

      <section className="pc-marketplace-stats">

        <div className="pc-marketplace-stat">
          <div className="pc-stat-icon purple-icon">▦</div>
          <div>
            <strong>{listings.length}</strong>
            <span>Available services</span>
          </div>
        </div>

        <div className="pc-marketplace-stat">
          <div className="pc-stat-icon blue-icon">♙</div>
          <div>
            <strong>{uniqueSellers}</strong>
            <span>Service providers</span>
          </div>
        </div>

        <div className="pc-marketplace-stat">
          <div className="pc-stat-icon green-icon">◇</div>
          <div>
            <strong>{categoriesWithCounts.filter(
              item => item.count > 0
            ).length}</strong>
            <span>Active categories</span>
          </div>
        </div>

        <div className="pc-marketplace-stat">
          <div className="pc-stat-icon orange-icon">◎</div>
          <div>
            <strong>Secure</strong>
            <span>Escrow-powered payments</span>
          </div>
        </div>

      </section>

      {/* PUBLISH SERVICE FORM */}

      {showCreateForm && (
        <section className="pc-marketplace-create">

          <div className="pc-marketplace-create-heading">
            <div>
              <span className="pc-marketplace-section-label">
                GROW YOUR BUSINESS
              </span>

              <h2>Publish your service</h2>

              <p>
                Tell clients what you offer and how you can help.
              </p>
            </div>

            <button
              type="button"
              className="pc-marketplace-close"
              onClick={() => setShowCreateForm(false)}
              aria-label="Close form"
            >
              ×
            </button>
          </div>

          {!user ? (
            <div className="pc-marketplace-login-note">
              Sign in to publish a service.
            </div>
          ) : (
            <form
              className="pc-marketplace-form"
              onSubmit={publishService}
            >

              <label>
                Service title

                <input
                  value={form.title}
                  onChange={event =>
                    updateForm('title', event.target.value)
                  }
                  maxLength={100}
                  placeholder="e.g. I will develop an Arduino IoT prototype"
                  required
                />
              </label>

              <label>
                Service description

                <textarea
                  value={form.description}
                  onChange={event =>
                    updateForm(
                      'description',
                      event.target.value
                    )
                  }
                  minLength={30}
                  maxLength={3000}
                  rows={5}
                  placeholder="Describe your service, deliverables and experience..."
                  required
                />
              </label>

              <div className="pc-marketplace-form-grid">

                <label>
                  Category

                  <select
                    value={form.category}
                    onChange={event =>
                      updateForm('category', event.target.value)
                    }
                  >
                    {CATEGORIES.map(item => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Price

                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={form.price}
                    onChange={event =>
                      updateForm('price', event.target.value)
                    }
                    placeholder="50"
                    required
                  />
                </label>

                <label>
                  Currency

                  <select
                    value={form.currency}
                    onChange={event =>
                      updateForm('currency', event.target.value)
                    }
                  >
                    <option value="USD">USD</option>
                    <option value="NGN">NGN</option>
                    <option value="EUR">EUR</option>
                    <option value="GBP">GBP</option>
                  </select>
                </label>

                <label>
                  Delivery time

                  <input
                    type="number"
                    min="1"
                    max="365"
                    step="1"
                    value={form.delivery_days}
                    onChange={event =>
                      updateForm(
                        'delivery_days',
                        event.target.value
                      )
                    }
                    required
                  />
                </label>

              </div>

              <label>
                Skills and tags

                <input
                  value={form.tags}
                  onChange={event =>
                    updateForm('tags', event.target.value)
                  }
                  maxLength={250}
                  placeholder="Arduino, IoT, React, Solidity..."
                />
              </label>

              <div className="pc-marketplace-form-footer">
                <p>
                  You can edit or deactivate your listing later.
                </p>

                <button
                  type="submit"
                  className="pc-marketplace-publish"
                  disabled={saving}
                >
                  {saving
                    ? 'Publishing...'
                    : 'Publish service →'}
                </button>
              </div>

            </form>
          )}

        </section>
      )}

      {/* SEARCH */}

      <section className="pc-marketplace-discovery">

        <div className="pc-marketplace-section-heading">
          <div>
            <span className="pc-marketplace-section-label">
              EXPLORE PACTCHAIN
            </span>

            <h2>Discover services</h2>

            <p>
              Find professionals who can help you achieve more.
            </p>
          </div>
        </div>

        <div className="pc-marketplace-search">

          <span className="pc-search-icon">⌕</span>

          <input
            type="search"
            aria-label="Search services"
            placeholder="Search for a service, skill or professional..."
            value={search}
            onChange={event =>
              setSearch(event.target.value)
            }
          />

          <button
            type="button"
            className="pc-marketplace-search-button"
            onClick={loadMarketplace}
            disabled={loading}
          >
            {loading ? 'Loading...' : 'Refresh'}
          </button>

        </div>

      </section>

      {/* CATEGORY FILTERS */}

      <section className="pc-marketplace-categories">

        <button
          type="button"
          className={
            category === 'All'
              ? 'pc-category-chip active'
              : 'pc-category-chip'
          }
          onClick={() => setCategory('All')}
        >
          All services
          <span>{listings.length}</span>
        </button>

        {categoriesWithCounts.map(item => (
          <button
            type="button"
            key={item.name}
            className={
              category === item.name
                ? 'pc-category-chip active'
                : 'pc-category-chip'
            }
            onClick={() => setCategory(item.name)}
          >
            {item.name}
            <span>{item.count}</span>
          </button>
        ))}

      </section>

      {/* LISTING HEADING */}

      <section className="pc-marketplace-listing-heading">

        <div>
          <h2>
            {category === 'All'
              ? 'Available services'
              : category}
          </h2>

          <p>
            {loading
              ? 'Fetching services...'
              : `${filteredListings.length} services available`}
          </p>
        </div>

        <span className="pc-marketplace-live">
          <span></span>
          Marketplace
        </span>

      </section>

      {/* SERVICE LISTINGS */}

      {loading ? (
        <div className="pc-marketplace-empty">
          <div className="pc-marketplace-loading-spinner"></div>
          <h3>Finding great services...</h3>
          <p>Loading available professionals.</p>
        </div>
      ) : filteredListings.length === 0 ? (
        <div className="pc-marketplace-empty">
          <div className="pc-marketplace-empty-icon">⌕</div>

          <h3>No services found</h3>

          <p>
            Try another search or choose a different category.
          </p>

          {(search || category !== 'All') && (
            <button
              type="button"
              className="pc-marketplace-reset"
              onClick={() => {
                setSearch('');
                setCategory('All');
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="pc-marketplace-grid">

          {filteredListings.map(listing => {
            const sellerName =
              listing.seller?.display_name ||
              'PactChain member';

            const isOwner =
              user?.id === listing.seller_id;

            return (
              <article
                className="pc-service-card"
                key={listing.id}
              >

                <div className="pc-service-card-header">
                  <span className="pc-service-category">
                    {listing.category}
                  </span>

                  <span className="pc-service-price">
                    {formatPrice(
                      listing.price,
                      listing.currency
                    )}
                  </span>
                </div>

                <div className="pc-service-card-content">

                  <h3>{listing.title}</h3>

                  <p className="pc-service-description">
                    {listing.description}
                  </p>

                  {Array.isArray(listing.tags) &&
                    listing.tags.length > 0 && (
                      <div className="pc-service-tags">
                        {listing.tags.map(tag => (
                          <span key={`${listing.id}-${tag}`}>
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                </div>

                <div className="pc-service-card-footer">

                  <div className="pc-service-seller">

                    {listing.seller?.avatar_url ? (
                      <img
                        src={listing.seller.avatar_url}
                        alt=""
                      />
                    ) : (
                      <span className="pc-service-avatar">
                        {getInitial(sellerName)}
                      </span>
                    )}

                    <div className="pc-service-seller-info">
                      <strong>{sellerName}</strong>
                      <span>Service provider</span>
                    </div>

                  </div>

                  <div className="pc-service-delivery">
                    <span>◷</span>
                    {listing.delivery_days} days
                  </div>

                </div>

                {/* HIRING REQUEST */}

                {isOwner ? (
                  <div className="pc-service-owner-note">
                    <span>✓</span>
                    Your published service
                  </div>
                ) : user ? (
                  <div className="pc-service-action">

                    <textarea
                      rows={2}
                      maxLength={1000}
                      value={
                        requestMessages[listing.id] || ''
                      }
                      onChange={event =>
                        setRequestMessages(previous => ({
                          ...previous,
                          [listing.id]: event.target.value
                        }))
                      }
                      placeholder="Briefly describe your project requirements..."
                      aria-label={`Project brief for ${listing.title}`}
                    />

                    <button
                      type="button"
                      className="pc-service-hire-button"
                      onClick={() =>
                        requestService(listing)
                      }
                      disabled={
                        requestingId === listing.id
                      }
                    >
                      {requestingId === listing.id
                        ? 'Sending request...'
                        : 'Request to hire →'}
                    </button>

                  </div>
                ) : (
                  <div className="pc-service-signin">
                    Sign in to request this service.
                  </div>
                )}

              </article>
            );
          })}

        </div>
      )}

      {/* MARKETPLACE FOOTER */}

      <section className="pc-marketplace-trust">

        <div className="pc-trust-icon">◇</div>

        <div>
          <h3>Work with confidence on PactChain</h3>

          <p>
            Hiring requests begin the conversation.
            Once both parties agree, a separate escrow
            transaction can be created to protect payment.
          </p>
        </div>

      </section>

    </div>
  );
}
