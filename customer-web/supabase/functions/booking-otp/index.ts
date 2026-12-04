import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const bookingSelectFields =
  "id, customer_id, customer_email, customer_name, customer_phone, pickup_location, pickup_latitude, pickup_longitude, drop_location, drop_latitude, drop_longitude, travel_date, travel_time, trip_type, rental_hours, car, status, created_at, status_updated_at, is_archived, archived_at";

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Unexpected error.";

const getPickupAt = (dateValue: string, timeValue: string) => {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeValue);
  if (!dateMatch || !timeMatch) return null;

  const [, year, month, day] = dateMatch;
  const [, hour, minute] = timeMatch;
  const localTimeAsUtc = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );
  const calendarDate = new Date(localTimeAsUtc);
  if (
    calendarDate.getUTCFullYear() !== Number(year) ||
    calendarDate.getUTCMonth() !== Number(month) - 1 ||
    calendarDate.getUTCDate() !== Number(day)
  ) {
    return null;
  }

  return new Date(localTimeAsUtc - 330 * 60 * 1000);
};

const sha256 = async (value: string, pepper: string) => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${pepper}:${value}`),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};

const normalizePhone = (value: string) => {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (/^\d{10}$/.test(digits)) return `+91${digits}`;
  if (/^91\d{10}$/.test(digits)) return `+${digits}`;
  if (/^\+[1-9]\d{7,14}$/.test(trimmed)) return trimmed;
  throw new Error("Valid phone number with country code required.");
};

const sendBookingConfirmationSms = async ({
  bookingId,
  car,
  customerName,
  customerPhone,
  dropLocation,
  pickupLabel,
  pickupLocation,
  rentalHours,
  tripType,
  travelDate,
  travelTime,
}: {
  bookingId: number;
  car: string;
  customerName: string;
  customerPhone: string;
  dropLocation: string;
  pickupLabel: string;
  pickupLocation: string;
  rentalHours: number | null;
  tripType: string;
  travelDate: string;
  travelTime: string;
}): Promise<"sent" | "not_configured" | "failed"> => {
  const authKey = Deno.env.get("MSG91_AUTH_KEY");
  const templateId = Deno.env.get("MSG91_CONFIRMATION_TEMPLATE_ID");
  if (!authKey || !templateId) {
    console.error("MSG91 booking SMS is not configured.");
    return "not_configured";
  }

  const rentalDetail =
    rentalHours === null ? "" : ` for ${rentalHours} hour(s)`;
  const tripDetails = `${tripType}${rentalDetail} - ${car}: ${pickupLabel || pickupLocation} to ${dropLocation} on ${travelDate} at ${travelTime}`;

  try {
    const response = await fetch("https://control.msg91.com/api/v5/flow/", {
      method: "POST",
      headers: {
        authkey: authKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        template_id: templateId,
        short_url: "0",
        recipients: [
          {
            mobiles: customerPhone.replace(/^\+/, ""),
            VAR1: customerName,
            VAR2: String(bookingId),
            VAR3: tripDetails,
          },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const responseText = await response.text();
    let responseBody: Record<string, unknown>;
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      console.error("MSG91 returned an invalid response.", response.status);
      return "failed";
    }

    if (!response.ok || responseBody.type === "error") {
      console.error("MSG91 booking SMS request failed.", response.status);
      return "failed";
    }

    return "sent";
  } catch (error) {
    console.error("MSG91 booking SMS request failed.", errorMessage(error));
    return "failed";
  }
};

const sendBookingWhatsAppNotification = async ({
  bookingId,
  car,
  customerName,
  customerPhone,
  dropLocation,
  pickupLabel,
  pickupLocation,
  rentalHours,
  tripType,
  travelDate,
  travelTime,
}: {
  bookingId: number;
  car: string;
  customerName: string;
  customerPhone: string;
  dropLocation: string;
  pickupLabel: string;
  pickupLocation: string;
  rentalHours: number | null;
  tripType: string;
  travelDate: string;
  travelTime: string;
}): Promise<"sent" | "not_configured" | "failed"> => {
  const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  const recipient = Deno.env.get("WHATSAPP_BOOKING_RECIPIENT");
  const templateName = Deno.env.get("WHATSAPP_BOOKING_TEMPLATE_NAME");
  const templateLanguage =
    Deno.env.get("WHATSAPP_BOOKING_TEMPLATE_LANGUAGE") || "en";
  const graphApiVersion = Deno.env.get("WHATSAPP_GRAPH_API_VERSION");

  if (
    !accessToken ||
    !phoneNumberId ||
    !recipient ||
    !templateName ||
    !graphApiVersion
  ) {
    console.error("WhatsApp booking notifications are not configured.");
    return "not_configured";
  }
  if (
    !/^\d+$/.test(phoneNumberId) ||
    !/^[a-z0-9_]+$/.test(templateName) ||
    !/^v\d+\.\d+$/.test(graphApiVersion)
  ) {
    console.error("WhatsApp booking notification configuration is invalid.");
    return "failed";
  }

  try {
    const recipientPhone = normalizePhone(recipient).replace(/\D/g, "");
    const pickupDetails =
      pickupLabel && pickupLabel !== pickupLocation
        ? `${pickupLabel} - ${pickupLocation}`
        : pickupLocation;
    const tripDetails =
      rentalHours === null ? tripType : `${tripType} (${rentalHours} hours)`;
    const response = await fetch(
      `https://graph.facebook.com/${graphApiVersion}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: recipientPhone,
          type: "template",
          template: {
            name: templateName,
            language: { code: templateLanguage },
            components: [
              {
                type: "body",
                parameters: [
                  String(bookingId),
                  customerName,
                  customerPhone,
                  tripDetails,
                  pickupDetails,
                  dropLocation,
                  travelDate,
                  travelTime,
                  car,
                ].map((text) => ({ type: "text", text })),
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    const responseBody: { messages?: unknown } | null = await response
      .json()
      .catch(() => null);
    if (
      !response.ok ||
      !Array.isArray(responseBody?.messages) ||
      responseBody.messages.length === 0
    ) {
      console.error("WhatsApp booking notification request failed.", response.status);
      return "failed";
    }

    return "sent";
  } catch (error) {
    console.error(
      "WhatsApp booking notification request failed.",
      errorMessage(error),
    );
    return "failed";
  }
};

const getAuthenticatedUser = async (request: Request) => {
  const authorization = request.headers.get("Authorization");
  if (!authorization) throw new Error("Login required.");

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    throw new Error("Supabase auth is not configured.");
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await userClient.auth.getUser();
  if (error || !data.user) throw new Error("Login required.");
  return data.user;
};

const getAuthenticatedRole = async (request: Request) => {
  const user = await getAuthenticatedUser(request);
  return user.app_metadata?.role;
};

const requireStaff = async (request: Request) => {
  const role = await getAuthenticatedRole(request);
  if (role !== "driver" && role !== "admin") {
    throw new Error("Staff access required.");
  }
};

const requireAdmin = async (request: Request) => {
  const user = await getAuthenticatedUser(request);
  if (user.app_metadata?.role !== "admin") {
    throw new Error("Admin access required.");
  }
  return user;
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  let payload: Record<string, unknown>;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON request." }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: "Supabase function is not configured." }, 500);
  }
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    if (payload.action === "create_booking") {
      let customerUser: { id: string; email?: string };
      try {
        customerUser = await getAuthenticatedUser(request);
      } catch (error) {
        return jsonResponse({ error: errorMessage(error) }, 401);
      }

      const customerName =
        typeof payload.customerName === "string" ? payload.customerName.trim() : "";
      const pickupLocation =
        typeof payload.pickupLocation === "string"
          ? payload.pickupLocation.trim()
          : "";
      const dropLocation =
        typeof payload.dropLocation === "string"
          ? payload.dropLocation.trim()
          : "";
      const travelDate =
        typeof payload.travelDate === "string" ? payload.travelDate : "";
      const travelTime =
        typeof payload.travelTime === "string" ? payload.travelTime : "";
      const car = typeof payload.car === "string" ? payload.car : "";
      const allowedTripTypes = [
        "Local Taxi",
        "Outstation",
        "Hourly Rental",
        "Airport",
      ];
      if (
        payload.tripType !== undefined &&
        (typeof payload.tripType !== "string" ||
          !allowedTripTypes.includes(payload.tripType))
      ) {
        return jsonResponse({ error: "Choose a valid trip type." }, 400);
      }
      const tripType =
        typeof payload.tripType === "string" &&
        allowedTripTypes.includes(payload.tripType)
          ? payload.tripType
          : "Local Taxi";
      const rentalHours =
        typeof payload.rentalHours === "number" &&
        Number.isInteger(payload.rentalHours)
          ? payload.rentalHours
          : null;
      const pickupAt = getPickupAt(travelDate, travelTime);

      if (
        !customerName ||
        !pickupLocation ||
        !dropLocation ||
        !pickupAt ||
        !car ||
        typeof payload.customerPhone !== "string"
      ) {
        return jsonResponse({ error: "Complete all booking details." }, 400);
      }
      if (
        (tripType === "Hourly Rental" &&
          (rentalHours === null || rentalHours < 1 || rentalHours > 24)) ||
        (tripType !== "Hourly Rental" && rentalHours !== null)
      ) {
        return jsonResponse(
          { error: "Choose a valid rental duration for hourly rentals." },
          400,
        );
      }
      if (pickupAt.getTime() <= Date.now()) {
        return jsonResponse(
          { error: "Pickup date and time must be in the future." },
          400,
        );
      }

      let customerPhone: string;
      try {
        customerPhone = normalizePhone(payload.customerPhone);
      } catch (error) {
        return jsonResponse({ error: errorMessage(error) }, 400);
      }

      const forwardedFor = request.headers.get("x-forwarded-for");
      const clientIp =
        request.headers.get("cf-connecting-ip") ||
        forwardedFor?.split(",")[0]?.trim() ||
        "unknown";
      const rateKeys = [
        { key: `phone:${await sha256(customerPhone, serviceRoleKey)}`, maximum: 3 },
        { key: `ip:${await sha256(clientIp, serviceRoleKey)}`, maximum: 10 },
      ];
      for (const rateLimit of rateKeys) {
        const { data: allowed, error: rateError } = await admin.rpc(
          "consume_booking_otp_rate_limit",
          {
            p_rate_key: rateLimit.key,
            p_max_requests: rateLimit.maximum,
            p_window_seconds: 3600,
          },
        );
        if (rateError) {
          console.error("Booking rate limit check failed", rateError.message);
          return jsonResponse(
            { error: "Booking service is temporarily unavailable." },
            503,
          );
        }
        if (!allowed) {
          return jsonResponse(
            { error: "Too many booking requests. Try again later." },
            429,
          );
        }
      }

      const { data: booking, error: insertError } = await admin
        .from("bookings")
        .insert({
          customer_id: customerUser.id,
          customer_email: customerUser.email ?? null,
          customer_name: customerName,
          customer_phone: customerPhone,
          pickup_location: pickupLocation,
          pickup_latitude:
            typeof payload.pickupLatitude === "number"
              ? payload.pickupLatitude
              : null,
          pickup_longitude:
            typeof payload.pickupLongitude === "number"
              ? payload.pickupLongitude
              : null,
          drop_location: dropLocation,
          drop_latitude:
            typeof payload.dropLatitude === "number" ? payload.dropLatitude : null,
          drop_longitude:
            typeof payload.dropLongitude === "number"
              ? payload.dropLongitude
              : null,
          travel_date: travelDate,
          travel_time: travelTime,
          car,
          trip_type: tripType,
          rental_hours: rentalHours,
          status: "Pending confirmation",
          pickup_at: pickupAt.toISOString(),
        })
        .select("id")
        .single();

      if (insertError) {
        console.error("Booking insert failed", insertError.message);
        return jsonResponse({ error: "Booking could not be saved." }, 500);
      }

      const pickupLabel =
        typeof payload.pickupLabel === "string" ? payload.pickupLabel.trim() : "";
      const notificationDetails = {
        bookingId: booking.id,
        car,
        customerName,
        customerPhone,
        dropLocation,
        pickupLabel,
        pickupLocation,
        rentalHours,
        tripType,
        travelDate,
        travelTime,
      };
      const [smsStatus, whatsappStatus] = await Promise.all([
        sendBookingConfirmationSms(notificationDetails),
        sendBookingWhatsAppNotification(notificationDetails),
      ]);

      return jsonResponse(
        {
          bookingId: booking.id,
          smsSent: smsStatus === "sent",
          smsStatus,
          whatsappSent: whatsappStatus === "sent",
          whatsappStatus,
          message:
            "Booking saved.",
        },
        201,
      );
    }

    if (
      payload.action === "get_booking" ||
      payload.action === "cancel_booking"
    ) {
      const bookingId = payload.bookingId;
      if (
        (typeof bookingId !== "number" && typeof bookingId !== "string") ||
        !/^\d+$/.test(String(bookingId)) ||
        typeof payload.customerPhone !== "string"
      ) {
        return jsonResponse({ error: "Valid booking details required." }, 400);
      }

      let customerPhone: string;
      try {
        customerPhone = normalizePhone(payload.customerPhone);
      } catch {
        return jsonResponse({ error: "Valid booking details required." }, 400);
      }

      if (payload.action === "get_booking") {
        const { data: booking, error } = await admin
          .from("bookings")
          .select("id, customer_phone, status")
          .eq("id", bookingId)
          .eq("is_archived", false)
          .maybeSingle();
        if (error) {
          console.error("Booking status lookup failed", error.message);
          return jsonResponse({ error: "Booking status could not be loaded." }, 500);
        }
        if (!booking || booking.customer_phone !== customerPhone) {
          return jsonResponse({ error: "Booking not found." }, 404);
        }
        return jsonResponse({
          booking: { id: booking.id, status: booking.status },
        });
      }

      const { data: booking, error: bookingError } = await admin
        .from("bookings")
        .select("id, customer_phone, status")
        .eq("id", bookingId)
        .eq("is_archived", false)
        .maybeSingle();
      if (bookingError) {
        console.error("Booking status update lookup failed", bookingError.message);
        return jsonResponse({ error: "Booking status could not be updated." }, 500);
      }
      if (!booking || booking.customer_phone !== customerPhone) {
        return jsonResponse({ error: "Booking not found." }, 404);
      }

      const eligibleStatuses = [
        "Pending confirmation",
        "Driver contacted",
        "Confirmed",
        "Customer confirmed",
      ];

      const { data: updatedBooking, error: updateError } = await admin
        .from("bookings")
        .update({ status: "Cancelled" })
        .eq("id", bookingId)
        .eq("is_archived", false)
        .eq("customer_phone", customerPhone)
        .in("status", eligibleStatuses)
        .select("id")
        .maybeSingle();
      if (updateError) {
        console.error("Booking status update failed", updateError.message);
        return jsonResponse({ error: "Booking could not be cancelled." }, 500);
      }
      if (!updatedBooking) {
        return jsonResponse(
          {
            error: "This booking is already updated or can no longer be cancelled.",
          },
          409,
        );
      }
      return jsonResponse({ cancelled: true });
    }

    if (payload.action === "confirm_booking") {
      try {
        await requireAdmin(request);
      } catch (error) {
        return jsonResponse({ error: errorMessage(error) }, 403);
      }
      const bookingId = payload.bookingId;
      if (
        (typeof bookingId !== "number" && typeof bookingId !== "string") ||
        !/^\d+$/.test(String(bookingId))
      ) {
        return jsonResponse({ error: "Valid booking ID required." }, 400);
      }

      const { data: booking, error } = await admin
        .from("bookings")
        .update({ status: "Confirmed" })
        .eq("id", bookingId)
        .eq("is_archived", false)
        .in("status", ["Pending confirmation", "Driver contacted"])
        .select("id")
        .maybeSingle();
      if (error) {
        console.error("Admin booking confirmation failed", error.message);
        return jsonResponse({ error: "Booking could not be confirmed." }, 500);
      }
      if (!booking) {
        return jsonResponse(
          { error: "Booking is already updated or no longer pending." },
          409,
        );
      }
      return jsonResponse({ confirmed: true });
    }

    if (payload.action === "list_customer_activity") {
      try {
        await requireAdmin(request);
      } catch (error) {
        return jsonResponse({ error: errorMessage(error) }, 403);
      }

      const offset = payload.offset ?? 0;
      if (
        typeof offset !== "number" ||
        !Number.isInteger(offset) ||
        offset < 0
      ) {
        return jsonResponse({ error: "Valid activity offset required." }, 400);
      }

      const pageSize = 100;
      const { data, error } = await admin
        .from("admin_customer_activity")
        .select(
          "id, user_id, event_type, email, full_name, phone, occurred_at, account_created_at, login_count, logout_count, booking_count",
        )
        .order("occurred_at", { ascending: false })
        .range(offset, offset + pageSize - 1);
      if (error) {
        console.error("Customer activity list failed", error.message);
        return jsonResponse(
          {
            error:
              "Customer activity could not be loaded. Apply the latest Supabase database migrations.",
          },
          503,
        );
      }

      const activities = data ?? [];
      return jsonResponse({
        activities,
        nextOffset: offset + activities.length,
        hasMore: activities.length === pageSize,
      });
    }

    if (payload.action === "list_archived_bookings") {
      try {
        await requireAdmin(request);
      } catch (error) {
        return jsonResponse({ error: errorMessage(error) }, 403);
      }

      const { data, error } = await admin
        .from("bookings")
        .select(bookingSelectFields)
        .eq("is_archived", true)
        .order("created_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false });
      if (error) {
        console.error("Archived booking list failed", error.message);
        return jsonResponse(
          { error: "Archived bookings could not be loaded." },
          500,
        );
      }
      return jsonResponse({ bookings: data });
    }

    if (
      payload.action === "archive_booking" ||
      payload.action === "restore_booking"
    ) {
      let adminUser: Awaited<ReturnType<typeof requireAdmin>>;
      try {
        adminUser = await requireAdmin(request);
      } catch (error) {
        return jsonResponse({ error: errorMessage(error) }, 403);
      }

      const bookingId = payload.bookingId;
      if (
        (typeof bookingId !== "number" && typeof bookingId !== "string") ||
        !/^\d+$/.test(String(bookingId))
      ) {
        return jsonResponse({ error: "Valid booking ID required." }, 400);
      }

      const archiving = payload.action === "archive_booking";
      const { data: booking, error } = await admin
        .from("bookings")
        .update(
          archiving
            ? {
                is_archived: true,
                archived_at: new Date().toISOString(),
                archived_by: adminUser.id,
              }
            : { is_archived: false },
        )
        .eq("id", bookingId)
        .eq("is_archived", !archiving)
        .select("id")
        .maybeSingle();
      if (error) {
        console.error(
          `Booking ${archiving ? "archive" : "restore"} failed`,
          error.message,
        );
        return jsonResponse(
          {
            error: `Booking could not be ${archiving ? "archived" : "restored"}.`,
          },
          500,
        );
      }
      if (!booking) {
        return jsonResponse(
          { error: "Booking is already in a different state or does not exist." },
          409,
        );
      }
      return jsonResponse(archiving ? { archived: true } : { restored: true });
    }

    if (
      payload.action === "list_bookings" ||
      payload.action === "mark_contacted" ||
      payload.action === "mark_completed" ||
      payload.action === "driver_cancel_booking"
    ) {
      try {
        await requireStaff(request);
      } catch (error) {
        return jsonResponse({ error: errorMessage(error) }, 403);
      }
    }

    if (payload.action === "list_bookings") {
      const { data, error } = await admin
        .from("bookings")
        .select(bookingSelectFields)
        .eq("is_archived", false)
        .order("created_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false });
      if (error) {
        console.error("Driver booking list failed", error.message);
        return jsonResponse({ error: "Bookings could not be loaded." }, 500);
      }
      return jsonResponse({ bookings: data });
    }

    if (payload.action === "mark_contacted") {
      const bookingId = payload.bookingId;
      if (
        (typeof bookingId !== "number" && typeof bookingId !== "string") ||
        !/^\d+$/.test(String(bookingId))
      ) {
        return jsonResponse({ error: "Valid booking ID required." }, 400);
      }

      const { data: booking, error } = await admin
        .from("bookings")
        .update({ status: "Driver contacted" })
        .eq("id", bookingId)
        .eq("is_archived", false)
        .eq("status", "Pending confirmation")
        .select("id")
        .maybeSingle();
      if (error) {
        console.error("Booking contact status update failed", error.message);
        return jsonResponse({ error: "Booking status could not be updated." }, 500);
      }
      if (!booking) {
        return jsonResponse(
          { error: "Booking is already updated or no longer available." },
          409,
        );
      }
      return jsonResponse({ updated: true });
    }

    if (payload.action === "mark_completed") {
      const bookingId = payload.bookingId;
      if (
        (typeof bookingId !== "number" && typeof bookingId !== "string") ||
        !/^\d+$/.test(String(bookingId))
      ) {
        return jsonResponse({ error: "Valid booking ID required." }, 400);
      }

      const { data: booking, error } = await admin
        .from("bookings")
        .update({ status: "Completed" })
        .eq("id", bookingId)
        .eq("is_archived", false)
        .in("status", ["Confirmed", "Customer confirmed"])
        .select("id")
        .maybeSingle();
      if (error) {
        console.error("Booking completion update failed", error.message);
        return jsonResponse({ error: "Booking could not be completed." }, 500);
      }
      if (!booking) {
        return jsonResponse(
          { error: "Booking is already updated or no longer active." },
          409,
        );
      }
      return jsonResponse({ completed: true });
    }

    if (payload.action === "driver_cancel_booking") {
      const bookingId = payload.bookingId;
      if (
        (typeof bookingId !== "number" && typeof bookingId !== "string") ||
        !/^\d+$/.test(String(bookingId))
      ) {
        return jsonResponse({ error: "Valid booking ID required." }, 400);
      }

      const { data: booking, error } = await admin
        .from("bookings")
        .update({ status: "Cancelled" })
        .eq("id", bookingId)
        .eq("is_archived", false)
        .in("status", [
          "Pending confirmation",
          "Driver contacted",
          "Confirmed",
          "Customer confirmed",
        ])
        .select("id")
        .maybeSingle();
      if (error) {
        console.error("Driver booking cancellation failed", error.message);
        return jsonResponse({ error: "Booking could not be cancelled." }, 500);
      }
      if (!booking) {
        return jsonResponse(
          { error: "Booking is already updated or no longer active." },
          409,
        );
      }
      return jsonResponse({ cancelled: true });
    }

    return jsonResponse({ error: "Unknown action." }, 400);
  } catch (error) {
    console.error("Booking service failed", error);
    return jsonResponse(
      { error: `Booking service failed: ${errorMessage(error)}` },
      500,
    );
  }
});
