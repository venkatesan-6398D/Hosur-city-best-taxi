import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { recordAuthActivity } from "./authActivity";
import "./DriverPortal.css";

function formatActivityTimestamp(value) {
  return value ? new Date(value).toLocaleString() : "Not recorded";
}

const bookingCsvColumns = [
  ["Booking ID", "id"],
  ["Customer", "customer_name"],
  ["Email", "customer_email"],
  ["Phone", "customer_phone"],
  ["Pickup", "pickup_location"],
  ["Drop", "drop_location"],
  ["Pickup date", "travel_date"],
  ["Pickup time", "travel_time"],
  ["Trip type", "trip_type"],
  ["Rental hours", "rental_hours"],
  ["Car", "car"],
  ["Status", "status"],
  ["Booked at", "created_at"],
  ["Status updated at", "status_updated_at"],
  ["Archived", "is_archived"],
  ["Archived at", "archived_at"],
];

const activityCsvColumns = [
  ["User ID", "user_id"],
  ["Event", "event_type"],
  ["Email", "email"],
  ["Name", "full_name"],
  ["Phone", "phone"],
  ["Account created at", "account_created_at"],
  ["Activity at", "occurred_at"],
  ["Login count", "login_count"],
  ["Logout count", "logout_count"],
  ["Booking count", "booking_count"],
];

function downloadCsv(filename, columns, rows) {
  const escapeCell = (value) => {
    let text = value == null ? "" : String(value);
    if (/^[\t\r=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const csv = [
    columns.map(([label]) => label),
    ...rows.map((row) => columns.map(([, key]) => row[key])),
  ]
    .map((row) => row.map(escapeCell).join(","))
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DriverPortal({ admin = false }) {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [bookings, setBookings] = useState([]);
  const [archivedBookings, setArchivedBookings] = useState([]);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [archivedLoadError, setArchivedLoadError] = useState("");
  const [activeTab, setActiveTab] = useState("bookings");
  const [customerActivities, setCustomerActivities] = useState([]);
  const [activityOffset, setActivityOffset] = useState(0);
  const [activityHasMore, setActivityHasMore] = useState(false);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityLoadError, setActivityLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const robotsMeta = document.createElement("meta");
    robotsMeta.name = "robots";
    robotsMeta.content = "noindex, nofollow";
    document.head.appendChild(robotsMeta);

    async function checkDriverSession() {
      const { data, error } = await supabase.auth.getUser();
      if (error && error.name !== "AuthSessionMissingError") {
        setMessage(error.message);
      } else if (
        data.user?.app_metadata?.role === (admin ? "admin" : "driver")
      ) {
        setUser(data.user);
        await loadBookings();
      }
      setCheckingAuth(false);
    }

    checkDriverSession();
    return () => robotsMeta.remove();
  }, [admin]);

  async function loadBookings() {
    const { data, error } = await supabase.functions.invoke("booking-otp", {
      body: { action: "list_bookings" },
    });

    if (error) {
      const failure = `Bookings load failed: ${error.message}`;
      setMessage(failure);
      return failure;
    }

    if (!Array.isArray(data?.bookings)) {
      const failure = "Bookings could not be loaded: invalid server response.";
      setMessage(failure);
      return failure;
    }

    setBookings(data.bookings);
    return "";
  }

  async function loadArchivedBookings() {
    setArchivedLoading(true);
    setArchivedLoadError("");
    try {
      const { data, error } = await supabase.functions.invoke("booking-otp", {
        body: { action: "list_archived_bookings" },
      });

      if (error) throw error;
      if (!Array.isArray(data?.bookings)) {
        throw new Error("Invalid server response.");
      }

      setArchivedBookings(data.bookings);
    } catch (error) {
      const failure = `Archived bookings load failed: ${error.message}`;
      setArchivedLoadError(failure);
      setMessage(failure);
    } finally {
      setArchivedLoading(false);
    }
  }

  async function downloadAllBookings() {
    setMessage("");
    setBusy(true);
    try {
      const { data: activeData, error: activeError } =
        await supabase.functions.invoke("booking-otp", {
          body: { action: "list_bookings" },
        });
      if (activeError) throw activeError;
      if (!Array.isArray(activeData?.bookings)) {
        throw new Error("Active booking response was invalid.");
      }

      let allBookings = activeData.bookings;
      if (admin) {
        const { data: archivedData, error: archivedError } =
          await supabase.functions.invoke("booking-otp", {
            body: { action: "list_archived_bookings" },
          });
        if (archivedError) throw archivedError;
        if (!Array.isArray(archivedData?.bookings)) {
          throw new Error("Archived booking response was invalid.");
        }
        allBookings = [...allBookings, ...archivedData.bookings];
      }

      downloadCsv("hosur-city-taxi-bookings.csv", bookingCsvColumns, allBookings);
      setMessage(`Downloaded ${allBookings.length} booking records.`);
    } catch (error) {
      setMessage(`Booking export failed: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function loadCustomerActivity({ append = false } = {}) {
    setActivityLoading(true);
    setActivityLoadError("");
    setMessage("");
    try {
      const offset = append ? activityOffset : 0;
      const { data, error } = await supabase.functions.invoke("booking-otp", {
        body: { action: "list_customer_activity", offset },
      });
      if (error) {
        let detail = error.message;
        if (error.context instanceof Response) {
          const responseBody = await error.context
            .clone()
            .json()
            .catch(() => null);
          detail = responseBody?.error || detail;
        }
        throw new Error(detail);
      }

      const nextActivities = data.activities || [];
      setCustomerActivities((current) =>
        append ? [...current, ...nextActivities] : nextActivities,
      );
      setActivityOffset(data.nextOffset || 0);
      setActivityHasMore(data.hasMore === true);
    } catch (error) {
      const failure = `Customer activity load failed: ${error.message}`;
      setActivityLoadError(failure);
      setMessage(failure);
    } finally {
      setActivityLoading(false);
    }
  }

  async function downloadCustomerActivity() {
    setMessage("");
    setBusy(true);
    try {
      const activities = [];
      let offset = 0;
      while (true) {
        const { data, error } = await supabase.functions.invoke("booking-otp", {
          body: { action: "list_customer_activity", offset },
        });
        if (error) throw error;
        if (!Array.isArray(data?.activities)) {
          throw new Error("Customer activity response was invalid.");
        }

        activities.push(...data.activities);
        if (data.hasMore !== true) break;
        if (!Number.isInteger(data.nextOffset) || data.nextOffset <= offset) {
          throw new Error("Customer activity pagination did not advance.");
        }
        offset = data.nextOffset;
      }

      downloadCsv(
        "hosur-city-customer-activity.csv",
        activityCsvColumns,
        activities,
      );
      setMessage(`Downloaded ${activities.length} customer activity records.`);
    } catch (error) {
      setMessage(`Customer activity export failed: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleLogin(event) {
    event.preventDefault();
    setMessage("");
    setBusy(true);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
      if (data.user?.app_metadata?.role !== (admin ? "admin" : "driver")) {
        await supabase.auth.signOut();
        throw new Error(
          admin
            ? "This account does not have admin access."
            : "Indha account driver account illa.",
        );
      }
      let activityWarning = "";
      try {
        await recordAuthActivity(data.user, "login");
      } catch (activityError) {
        console.error("Unable to record staff login:", activityError);
        activityWarning = `Login succeeded, but activity could not be saved: ${activityError.message}`;
      }
      setUser(data.user);
      const bookingError = await loadBookings();
      if (activityWarning || bookingError) {
        setMessage([activityWarning, bookingError].filter(Boolean).join(" "));
      }
    } catch (error) {
      setMessage(error.message || "Driver login failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkContacted(bookingId) {
    setMessage("");
    setBusy(true);
    try {
      const { error } = await supabase.functions.invoke("booking-otp", {
        body: { action: "mark_contacted", bookingId },
      });
      if (error) throw error;
      setMessage("Customer contact status update aachu.");
      await loadBookings();
    } catch (error) {
      setMessage(`Booking update failed: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmBooking(bookingId) {
    if (!window.confirm(`Confirm booking #${bookingId}?`)) return;

    setMessage("");
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("booking-otp", {
        body: { action: "confirm_booking", bookingId },
      });
      if (error) throw error;
      if (!data?.confirmed) throw new Error("Booking could not be confirmed.");
      setMessage(`Booking #${bookingId} confirmed.`);
      await loadBookings();
    } catch (error) {
      setMessage(`Booking confirmation failed: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkCompleted(bookingId) {
    const confirmed = window.confirm(
      "Confirm that the passenger has been dropped off and complete this trip?",
    );
    if (!confirmed) return;

    setMessage("");
    setBusy(true);
    try {
      const { error } = await supabase.functions.invoke("booking-otp", {
        body: { action: "mark_completed", bookingId },
      });
      if (error) throw error;
      setMessage("Trip completed nu update panniyachu.");
      await loadBookings();
    } catch (error) {
      setMessage(`Trip completion update failed: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelBooking(bookingId) {
    const confirmed = window.confirm(
      "Cancel this booking? The cancelled record will remain in the admin history.",
    );
    if (!confirmed) return;

    setMessage("");
    setBusy(true);
    try {
      const { error } = await supabase.functions.invoke("booking-otp", {
        body: { action: "driver_cancel_booking", bookingId },
      });
      if (error) throw error;
      setMessage("Booking cancelled; record kept in booking history.");
      await loadBookings();
    } catch (error) {
      setMessage(`Booking cancellation failed: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleArchiveBooking(bookingId) {
    const confirmed = window.confirm(
      `Archive booking #${bookingId}? It will leave the active list and remain available in Archived bookings.`,
    );
    if (!confirmed) return;

    setMessage("");
    setBusy(true);
    try {
      const { error } = await supabase.functions.invoke("booking-otp", {
        body: { action: "archive_booking", bookingId },
      });
      if (error) throw error;
      setMessage(`Booking #${bookingId} moved to Archived bookings.`);
      await loadBookings();
    } catch (error) {
      setMessage(`Booking archive failed: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreBooking(bookingId) {
    setMessage("");
    setBusy(true);
    try {
      const { error } = await supabase.functions.invoke("booking-otp", {
        body: { action: "restore_booking", bookingId },
      });
      if (error) throw error;
      setMessage(`Booking #${bookingId} restored to the active list.`);
      await loadArchivedBookings();
      await loadBookings();
    } catch (error) {
      setMessage(`Booking restore failed: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    let activityWarning = "";
    try {
      const { data, error: userError } = await supabase.auth.getUser();
      if (userError) {
        activityWarning = `Logout activity could not be saved: ${userError.message}`;
      } else if (data.user) {
        try {
          await recordAuthActivity(data.user, "logout");
        } catch (activityError) {
          console.error("Unable to record staff logout:", activityError);
          activityWarning = `Logged out, but activity could not be saved: ${activityError.message}`;
        }
      }

      const { error } = await supabase.auth.signOut();
      if (error) throw error;

      setUser(null);
      setBookings([]);
      setArchivedBookings([]);
      setArchivedLoadError("");
      setCustomerActivities([]);
      setActivityOffset(0);
      setActivityLoadError("");
      setMessage(activityWarning);
    } catch (error) {
      setMessage(error.message || "Unable to log out.");
    }
  }

  if (checkingAuth) {
    return <main className="driver-portal">Driver access check pannudhu...</main>;
  }

  if (!user) {
    return (
      <main className="driver-portal">
        <section className="driver-card">
          <h1>{admin ? "Admin Login" : "Driver Login"}</h1>
          <p>
            {admin
              ? "Sign in with the admin email registered in Supabase."
              : "Customer booking details paakka driver account-la login pannunga."}
          </p>
          <form className="driver-login-form" onSubmit={handleLogin}>
            <label htmlFor={admin ? "admin-email" : "driver-email"}>
              {admin ? "Admin email" : "Email"}
            </label>
            <input
              id={admin ? "admin-email" : "driver-email"}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="username"
              required
            />
            <label htmlFor={admin ? "admin-password" : "driver-password"}>
              Password
            </label>
            <input
              id={admin ? "admin-password" : "driver-password"}
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
            <button type="submit" disabled={busy}>
              {busy ? "Please wait..." : "Login"}
            </button>
          </form>
          {message && <p className="driver-message" role="alert">{message}</p>}
          <a href="/">Back to taxi website</a>
        </section>
      </main>
    );
  }

  return (
    <main className="driver-portal">
      <header className="driver-header">
        <div>
          <p>Hosur City Best Taxi</p>
          <h1>{admin ? "Booking approvals" : "Customer bookings"}</h1>
        </div>
        <div className="driver-header-actions">
          <button
            type="button"
            onClick={() => {
              setMessage("");
              if (admin && activeTab === "activity") {
                loadCustomerActivity();
              } else if (admin && activeTab === "archived") {
                loadArchivedBookings();
              } else {
                loadBookings();
              }
            }}
            disabled={busy}
          >
            Refresh
          </button>
          {admin && (
            <button
              type="button"
              onClick={downloadAllBookings}
              disabled={busy}
            >
              Download all bookings
            </button>
          )}
          <button type="button" onClick={handleLogout}>Logout</button>
        </div>
      </header>
      {admin && (
        <nav className="driver-portal-tabs" aria-label="Admin sections">
          <button
            type="button"
            aria-pressed={activeTab === "bookings"}
            onClick={() => setActiveTab("bookings")}
          >
            Bookings
          </button>
          <button
            type="button"
            aria-pressed={activeTab === "archived"}
            onClick={() => {
              setActiveTab("archived");
              loadArchivedBookings();
            }}
          >
            Archived bookings
          </button>
          <button
            type="button"
            aria-pressed={activeTab === "activity"}
            onClick={() => {
              setActiveTab("activity");
              loadCustomerActivity();
            }}
          >
            Customer accounts & activity
          </button>
        </nav>
      )}
      {admin && activeTab === "activity" && (
        <div className="driver-section-actions">
          <button
            type="button"
            onClick={downloadCustomerActivity}
            disabled={busy}
          >
            Download all customer activity
          </button>
        </div>
      )}
      {message && <p className="driver-message" role="status">{message}</p>}
      {admin && activeTab === "activity" ? (
        activityLoading && customerActivities.length === 0 ? (
          <section className="driver-card">
            <p>Loading customer activity...</p>
          </section>
        ) : activityLoadError && customerActivities.length === 0 ? (
          <section className="driver-card">
            <p>{activityLoadError}</p>
          </section>
        ) : customerActivities.length === 0 ? (
          <section className="driver-card">
            <p>
              No customer activity has been recorded yet. Apply the latest
              Supabase migrations if this is unexpected.
            </p>
          </section>
        ) : (
          <>
            <div className="driver-booking-list">
              {customerActivities.map((activity) => (
                <article className="driver-card" key={activity.id}>
                  <h2>{activity.full_name || "Customer account"}</h2>
                  <p>Email: {activity.email || "Not recorded"}</p>
                  <p>Phone: {activity.phone || "Not recorded"}</p>
                  <p>
                    Account created:{" "}
                    {formatActivityTimestamp(activity.account_created_at)}
                  </p>
                  <p>
                    Activity: <strong>{activity.event_type}</strong> —{" "}
                    {formatActivityTimestamp(activity.occurred_at)}
                  </p>
                  <p>
                    Sign-ins: {activity.login_count} · Logouts:{" "}
                    {activity.logout_count} · Bookings: {activity.booking_count}
                  </p>
                </article>
              ))}
            </div>
            {activityHasMore && (
              <button
                type="button"
                onClick={() => loadCustomerActivity({ append: true })}
                disabled={activityLoading}
              >
                {activityLoading ? "Loading..." : "Load more activity"}
              </button>
            )}
          </>
        )
      ) : admin && activeTab === "archived" ? (
        archivedLoading ? (
          <section className="driver-card">
            <p>Loading archived bookings...</p>
          </section>
        ) : archivedLoadError ? (
          <section className="driver-card">
            <p>{archivedLoadError}</p>
          </section>
        ) : archivedBookings.length === 0 ? (
          <section className="driver-card">
            <p>No archived bookings.</p>
          </section>
        ) : (
          <div className="driver-booking-list">
            {archivedBookings.map((booking) => (
              <article className="driver-card" key={booking.id}>
                <h2>Booking #{booking.id}</h2>
                <p>Customer: {booking.customer_name}</p>
                <p>Email: {booking.customer_email || "Not linked"}</p>
                <p>Phone: {booking.customer_phone}</p>
                <p>Pickup: {booking.pickup_location}</p>
                <p>Drop: {booking.drop_location}</p>
                <p>
                  Pickup date/time: {booking.travel_date} {booking.travel_time}
                </p>
                <p>Booked at: {formatActivityTimestamp(booking.created_at)}</p>
                <p>Status: <strong>{booking.status}</strong></p>
                <p>
                  Status last changed:{" "}
                  {formatActivityTimestamp(booking.status_updated_at)}
                </p>
                <p>Archived at: {formatActivityTimestamp(booking.archived_at)}</p>
                <div className="driver-booking-actions">
                  <button
                    type="button"
                    onClick={() => handleRestoreBooking(booking.id)}
                    disabled={busy}
                  >
                    Restore booking
                  </button>
                </div>
              </article>
            ))}
          </div>
        )
      ) : bookings.length === 0 ? (
        <section className="driver-card">
          <p>
            No bookings yet. Customer booking requests will appear here after
            they submit the booking form.
          </p>
        </section>
      ) : (
        <div className="driver-booking-list">
          {bookings.map((booking) => {
            const isClosed = ["Cancelled", "Completed"].includes(booking.status);
            const origin =
              booking.pickup_latitude != null &&
              booking.pickup_longitude != null
                ? `${booking.pickup_latitude},${booking.pickup_longitude}`
                : booking.pickup_location;
            const destination =
              booking.drop_latitude != null && booking.drop_longitude != null
                ? `${booking.drop_latitude},${booking.drop_longitude}`
                : booking.drop_location;
            const directions = new URL(
              "https://www.google.com/maps/dir/",
            );
            directions.search = new URLSearchParams({
              api: "1",
              origin,
              destination,
              travelmode: "driving",
            }).toString();

            return (
              <article className="driver-card" key={booking.id}>
                <h2>Booking #{booking.id}</h2>
                <p>Customer: {booking.customer_name}</p>
                <p>Email: {booking.customer_email || "Not linked"}</p>
                <p>Phone: {booking.customer_phone}</p>
                <p>Pickup: {booking.pickup_location}</p>
                <p>Drop: {booking.drop_location}</p>
                <p>
                  Pickup date/time: {booking.travel_date} {booking.travel_time}
                </p>
                <p>Booked at: {formatActivityTimestamp(booking.created_at)}</p>
                <p>
                  Status last changed:{" "}
                  {formatActivityTimestamp(booking.status_updated_at)}
                </p>
                <p>
                  Trip: {booking.trip_type || "Local Taxi"}
                  {booking.rental_hours
                    ? ` (${booking.rental_hours} hours)`
                    : ""}
                </p>
                <p>Car: {booking.car}</p>
                <p>Status: <strong>{booking.status}</strong></p>
                <p>
                  <a href={`tel:${booking.customer_phone}`}>
                    Call customer: {booking.customer_phone}
                  </a>
                </p>
                <p>
                  <a
                    href={`https://wa.me/${booking.customer_phone.replace(/\D/g, "")}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    WhatsApp customer
                  </a>
                </p>
                {(!isClosed || admin) && (
                  <div className="driver-booking-actions">
                      {!isClosed && (
                        <>
                          {admin &&
                            [
                              "Pending confirmation",
                              "Driver contacted",
                            ].includes(booking.status) && (
                              <button
                                type="button"
                                className="driver-complete-button"
                                onClick={() => handleConfirmBooking(booking.id)}
                                disabled={busy}
                              >
                                Confirm booking
                              </button>
                            )}
                          {!admin &&
                            booking.status === "Pending confirmation" && (
                              <button
                                type="button"
                                onClick={() => handleMarkContacted(booking.id)}
                                disabled={busy}
                              >
                                Mark customer contacted
                              </button>
                            )}
                          <a
                            className="driver-directions"
                            href={directions.toString()}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Show route to drop in Google Maps
                          </a>
                          {["Confirmed", "Customer confirmed"].includes(
                            booking.status,
                          ) && (
                            <button
                              type="button"
                              className="driver-complete-button"
                              onClick={() => handleMarkCompleted(booking.id)}
                              disabled={busy}
                            >
                              Mark trip completed
                            </button>
                          )}
                          <button
                            type="button"
                            className="driver-cancel-button"
                            onClick={() => handleCancelBooking(booking.id)}
                            disabled={busy}
                          >
                            Cancel booking
                          </button>
                        </>
                      )}
                      {admin && (
                        <button
                          type="button"
                          className="driver-archive-button"
                          onClick={() => handleArchiveBooking(booking.id)}
                          disabled={busy}
                        >
                          Archive booking
                        </button>
                      )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
