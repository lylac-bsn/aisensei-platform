const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { callerIsOwner } = require("./cost-summary");
const { pushTo } = require("./push");
const { availabilityConflict, bookingWindowError, cancelBlocked, occurrenceEndMs } = require("./class-schedule");

const REGION = "asia-northeast1";
const GAMES = new Set(["minecraft", "roblox"]);
const LEVELS = new Set(["beginner", "intermediate", "advanced"]);
const MAX_CAPACITY = 6;

function db() {
  return getFirestore();
}

async function notifyUser(userId, item) {
  if (!userId) return;
  await db().collection("inbox").doc(userId).collection("items").doc().set({
    ...item,
    read: false,
    createdAt: FieldValue.serverTimestamp(),
  });
  await pushTo(userId, item.title, item.body);
}

async function callerUser(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "ログインが必要です。");
  }
  const snap = await db().collection("users").doc(request.auth.uid).get();
  if (!snap.exists) {
    throw new HttpsError("permission-denied", "アカウントが見つかりません。");
  }
  // Auth token email must win over any client-writable Firestore email field.
  return {
    uid: request.auth.uid,
    ...snap.data(),
    email: request.auth.token?.email || snap.data()?.email || "",
  };
}

function isTeacher(user) {
  return user.role === "admin" || user.role === "owner";
}

function jstParts(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function shiftClassStart(startsAtMs, repeat, index) {
  if (index === 0 || repeat === "none") return new Date(startsAtMs);
  const dayMs = 24 * 60 * 60 * 1000;
  if (repeat === "daily") return new Date(startsAtMs + index * dayMs);
  if (repeat === "weekly") return new Date(startsAtMs + index * 7 * dayMs);
  if (repeat === "fortnightly") return new Date(startsAtMs + index * 14 * dayMs);
  const parts = jstParts(new Date(startsAtMs));
  let year = Number(parts.year);
  let month = Number(parts.month) + index;
  while (month > 12) {
    month -= 12;
    year += 1;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(Number(parts.day), lastDay);
  const pad = (value) => String(value).padStart(2, "0");
  return new Date(`${year}-${pad(month)}-${pad(day)}T${parts.hour}:${parts.minute}:00+09:00`);
}

function slotKeyFromDate(date) {
  const p = jstParts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Last moment of a JST calendar month. `month` is 1–12. */
function endOfJstMonth(year, month) {
  return new Date(Date.UTC(year, month, 0, 14, 59, 59));
}

function expiryForGrant(now, rolloverMonths) {
  const p = jstParts(now);
  let year = Number(p.year);
  let month = Number(p.month) + rolloverMonths;
  while (month > 12) {
    month -= 12;
    year += 1;
  }
  return endOfJstMonth(year, month);
}

function monthKey(now) {
  const p = jstParts(now);
  return `${p.year}-${p.month}`;
}

function liveLots(lots, nowMs) {
  return (Array.isArray(lots) ? lots : []).filter((lot) => {
    const expires = lot.expiresAt?.toMillis?.() ?? lot.expiresAt ?? 0;
    return Number(lot.remaining) > 0 && expires > nowMs;
  });
}

function availableOf(lots) {
  return lots.reduce((sum, lot) => sum + Number(lot.remaining || 0), 0);
}

async function ticketPolicy() {
  const snap = await db().collection("settings").doc("ticketPolicy").get();
  const data = snap.exists ? snap.data() : {};
  const ticketsPerMonth = clampInt(data.ticketsPerMonth, 2, 0, 99);
  const rolloverMonths = clampInt(data.rolloverMonths, 1, 0, 36);
  return { ticketsPerMonth, rolloverMonths };
}

async function classPolicy() {
  const snap = await db().collection("settings").doc("classPolicy").get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  const hours = (value) => (value == null || value === "" ? null : clampInt(value, 0, 0, 24 * 60));
  return {
    bookingOpensHours: hours(data.bookingOpensHours),
    bookingCutoffHours: hours(data.bookingCutoffHours),
    cancelCutoffHours: hours(data.cancelCutoffHours),
  };
}

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function spendOne(lots, nowMs) {
  const next = liveLots(lots, nowMs).sort((a, b) => {
    const ae = a.expiresAt?.toMillis?.() ?? a.expiresAt;
    const be = b.expiresAt?.toMillis?.() ?? b.expiresAt;
    return ae - be;
  });
  if (!next.length) return null;
  next[0] = { ...next[0], remaining: Number(next[0].remaining) - 1 };
  return next.filter((lot) => lot.remaining > 0);
}

function grantLot(lots, now, count, rolloverMonths) {
  const key = monthKey(now);
  const next = liveLots(lots, now.getTime());
  if (next.some((lot) => lot.monthKey === key)) {
    return { lots: next, granted: false };
  }
  next.push({
    id: key,
    monthKey: key,
    remaining: count,
    expiresAt: Timestamp.fromDate(expiryForGrant(now, rolloverMonths)),
  });
  return { lots: next, granted: true };
}

exports.publishClass = onCall({ region: REGION }, async (request) => {
  const user = await callerUser(request);
  if (!isTeacher(user)) {
    throw new HttpsError("permission-denied", "先生だけがクラスを公開できます。");
  }
  const title = String(request.data?.title || "").trim().slice(0, 80);
  const game = String(request.data?.game || "");
  const difficulty = String(request.data?.difficulty || "");
  const startsAtMs = Number(request.data?.startsAt);
  const endsAtMs = Number(request.data?.endsAt);
  const capacity = clampInt(request.data?.capacity, MAX_CAPACITY, 1, MAX_CAPACITY);
  const repeatNames = new Set(["none", "daily", "weekly", "fortnightly", "monthly"]);
  let repeat = String(request.data?.repeat || "");
  let count;
  if (!repeatNames.has(repeat)) {
    count = clampInt(request.data?.weeks, 1, 1, 12);
    repeat = count > 1 ? "weekly" : "none";
  } else {
    count = repeat === "none" ? 1 : clampInt(request.data?.count, 4, 2, 12);
  }
  if (!title || !GAMES.has(game) || !LEVELS.has(difficulty)) {
    throw new HttpsError("invalid-argument", "タイトル、ゲーム、レベルを確認してください。");
  }
  if (!Number.isFinite(startsAtMs) || !Number.isFinite(endsAtMs) || endsAtMs <= startsAtMs) {
    throw new HttpsError("invalid-argument", "開始と終了の時刻を確認してください。");
  }
  let teacherId = user.uid;
  let teacherName = String(user.displayName || user.email || "先生").slice(0, 50);
  const requestedTeacher = String(request.data?.teacherId || "");
  if (requestedTeacher && requestedTeacher !== user.uid) {
    if (!callerIsOwner(user, request.auth.token?.email)) {
      throw new HttpsError("permission-denied", "他の先生のクラスはオーナーだけが作れます。");
    }
    if (!/^[A-Za-z0-9]{1,128}$/.test(requestedTeacher)) {
      throw new HttpsError("invalid-argument", "担当の先生を確認してください。");
    }
    const teacher = await db().collection("users").doc(requestedTeacher).get();
    if (!teacher.exists || !isTeacher({ role: teacher.data().role })) {
      throw new HttpsError("invalid-argument", "担当の先生を確認してください。");
    }
    teacherId = requestedTeacher;
    teacherName = String(teacher.data().displayName || teacher.data().email || "先生").slice(0, 50);
  }
  const status = request.data?.status === "draft" ? "draft" : "open";
  const instructions = String(request.data?.instructions || "").trim().slice(0, 600);
  const availability = await db().collection("teacherPrivate").doc(teacherId).collection("availability").doc("settings").get();
  const ids = [];
  const duration = occurrenceEndMs(startsAtMs, endsAtMs, repeat) - startsAtMs;
  if (availability.exists) {
    for (let index = 0; index < count; index += 1) {
      const startsAt = shiftClassStart(startsAtMs, repeat, index);
      const conflict = availabilityConflict(availability.data(), startsAt.getTime(), startsAt.getTime() + duration);
      if (conflict) throw new HttpsError("failed-precondition", conflict);
    }
  }
  for (let index = 0; index < count; index += 1) {
    const startsAt = shiftClassStart(startsAtMs, repeat, index);
    const ref = db().collection("classes").doc();
    await ref.set({
      teacherId,
      teacherName,
      title: count > 1 ? `${title} (${index + 1}/${count})` : title,
      game,
      difficulty,
      startsAt: Timestamp.fromDate(startsAt),
      endsAt: Timestamp.fromDate(new Date(startsAt.getTime() + duration)),
      slotKey: slotKeyFromDate(startsAt),
      capacity,
      bookedCount: 0,
      status,
      instructions,
      seriesWeeks: count,
      seriesRepeat: repeat,
      seriesCount: count,
      createdAt: FieldValue.serverTimestamp(),
    });
    ids.push(ref.id);
  }
  return { id: ids[0], ids };
});

exports.bookClass = onCall({ region: REGION }, async (request) => {
  const user = await callerUser(request);
  const classId = String(request.data?.classId || "");
  let studentId = String(request.data?.studentId || user.uid);
  if (!/^[A-Za-z0-9]{1,128}$/.test(classId) || !/^[A-Za-z0-9]{1,128}$/.test(studentId)) {
    throw new HttpsError("invalid-argument", "予約の指定が正しくありません。");
  }
  if (user.role === "parent") {
    const links = Array.isArray(user.linkedStudentIds) ? user.linkedStudentIds : [];
    if (!links.includes(studentId)) {
      throw new HttpsError("permission-denied", "リンクした子どもの予約だけできます。");
    }
  } else if (user.role === "user" || user.role === "student" || !user.role) {
    studentId = user.uid;
  } else {
    throw new HttpsError("permission-denied", "生徒か保護者が予約できます。");
  }

  const bookingId = `${classId}__${studentId}`;
  const policy = await classPolicy();
  let notice = null;
  try {
    await db().runTransaction(async (tx) => {
      const classRef = db().collection("classes").doc(classId);
      const bookingRef = db().collection("bookings").doc(bookingId);
      const balanceRef = db().collection("ticketBalances").doc(studentId);
      const studentRef = db().collection("users").doc(studentId);

      // All transaction reads first.
      const [classSnap, existing, balanceSnap, studentSnap] = await Promise.all([
        tx.get(classRef),
        tx.get(bookingRef),
        tx.get(balanceRef),
        tx.get(studentRef),
      ]);
      if (!classSnap.exists || classSnap.data().status !== "open") {
        throw new HttpsError("not-found", "そのクラスは予約できません。");
      }
      const klass = classSnap.data();
      const slotKey = String(klass.slotKey || "").trim();
      if (!slotKey) {
        throw new HttpsError("failed-precondition", "このクラスは予約できません。時間情報を確認してください。");
      }
      const startsAtMs = klass.startsAt?.toMillis?.() || 0;
      const windowError = bookingWindowError(startsAtMs, Date.now(), policy);
      if (windowError) throw new HttpsError("failed-precondition", windowError);
      if (Number(klass.bookedCount || 0) >= Number(klass.capacity || MAX_CAPACITY)) {
        throw new HttpsError("resource-exhausted", "席が埋まっています。");
      }
      if (existing.exists && existing.data().status === "booked") {
        throw new HttpsError("already-exists", "このクラスは予約済みです。");
      }
      const holdRef = db().collection("slotHolds").doc(`${studentId}__${slotKey}`);
      const hold = await tx.get(holdRef);
      if (hold.exists) {
        throw new HttpsError("already-exists", "同じ時間に別のクラスが予約されています。");
      }
      const nowMs = Date.now();
      const spent = spendOne(balanceSnap.exists ? balanceSnap.data().lots : [], nowMs);
      if (!spent) {
        throw new HttpsError("failed-precondition", "チケットがありません。");
      }
      const studentName = String(studentSnap.data()?.displayName || "生徒").slice(0, 40);

      tx.set(balanceRef, {
        lots: spent,
        available: availableOf(spent),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.set(holdRef, {
        studentId,
        slotKey,
        classId,
        bookingId,
      });
      tx.set(bookingRef, {
        classId,
        studentId,
        studentName,
        classTitle: String(klass.title || "").slice(0, 80),
        teacherName: String(klass.teacherName || "").slice(0, 50),
        startsAt: klass.startsAt || null,
        bookedBy: user.uid,
        teacherId: klass.teacherId,
        slotKey,
        status: "booked",
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.update(classRef, { bookedCount: FieldValue.increment(1) });
      notice = {
        studentId,
        studentName,
        classId,
        teacherId: klass.teacherId || "",
        title: String(klass.title || "クラス").slice(0, 80),
        parentIds: Array.isArray(studentSnap.data()?.linkedParentIds) ? studentSnap.data().linkedParentIds : [],
      };
    });
  } catch (error) {
    console.error("[bookClass]", error?.code || "", error?.message || error);
    if (error instanceof HttpsError) throw error;
    // Transactions sometimes wrap HttpsError; preserve the user-facing message when present.
    const code = String(error?.code || "");
    const message = String(error?.message || "");
    if (code.startsWith("functions/") || ["not-found", "already-exists", "failed-precondition", "resource-exhausted", "permission-denied", "invalid-argument"].includes(code)) {
      throw new HttpsError(code.replace(/^functions\//, ""), message || "予約できませんでした。");
    }
    if (/チケット|予約|席|クラス|時間/.test(message)) {
      throw new HttpsError("failed-precondition", message);
    }
    throw new HttpsError("internal", "予約できませんでした。");
  }
  if (notice) {
    try {
      await notifyUser(notice.studentId, {
        type: "booking",
        title: "クラスを予約しました",
        body: notice.title,
        classId: notice.classId,
      });
      for (const parentId of notice.parentIds) {
        if (!parentId || parentId === notice.studentId) continue;
        await notifyUser(parentId, {
          type: "booking",
          title: "クラスを予約しました",
          body: `${notice.studentName} · ${notice.title}`,
          classId: notice.classId,
        });
      }
      if (notice.teacherId && notice.teacherId !== notice.studentId) {
        await notifyUser(notice.teacherId, {
          type: "booking",
          title: "新しい予約",
          body: `${notice.studentName} · ${notice.title}`,
          classId: notice.classId,
        });
      }
    } catch (error) {
      console.error("booking notice failed", error?.message || error);
    }
  }
  return { id: bookingId };
});

exports.deleteClass = onCall({ region: REGION }, async (request) => {
  const user = await callerUser(request);
  if (!isTeacher(user)) {
    throw new HttpsError("permission-denied", "先生だけがクラスを削除できます。");
  }
  const classId = String(request.data?.classId || "");
  if (!/^[A-Za-z0-9]{1,128}$/.test(classId)) {
    throw new HttpsError("invalid-argument", "クラスを確認してください。");
  }
  const classRef = db().collection("classes").doc(classId);
  const classSnap = await classRef.get();
  if (!classSnap.exists) {
    throw new HttpsError("not-found", "クラスが見つかりません。");
  }
  const klass = classSnap.data() || {};
  if (klass.status !== "open") {
    throw new HttpsError("failed-precondition", "このクラスはすでに削除されています。");
  }
  const owner = callerIsOwner(user, request.auth.token?.email);
  if (klass.teacherId !== user.uid && !owner) {
    throw new HttpsError("permission-denied", "自分のクラスだけ削除できます。");
  }

  const bookings = await db().collection("bookings")
    .where("classId", "==", classId)
    .where("status", "==", "booked")
    .get();
  const policy = await ticketPolicy();
  const refundExpires = Timestamp.fromDate(expiryForGrant(new Date(), policy.rolloverMonths));
  const notices = [];

  for (const bookingDoc of bookings.docs) {
    await db().runTransaction(async (tx) => {
      const bookingRef = bookingDoc.ref;
      const bookingSnap = await tx.get(bookingRef);
      if (!bookingSnap.exists || bookingSnap.data().status !== "booked") return;
      const booking = bookingSnap.data();
      const balanceRef = db().collection("ticketBalances").doc(booking.studentId);
      const holdRef = db().collection("slotHolds").doc(`${booking.studentId}__${booking.slotKey}`);
      const balanceSnap = await tx.get(balanceRef);
      const lots = liveLots(balanceSnap.exists ? balanceSnap.data().lots : [], Date.now());
      const refundKey = `refund-${bookingDoc.id}`;
      if (!lots.some((lot) => lot.id === refundKey)) {
        lots.push({
          id: refundKey,
          monthKey: monthKey(new Date()),
          remaining: 1,
          expiresAt: refundExpires,
        });
      }
      tx.set(balanceRef, {
        lots,
        available: availableOf(lots),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.delete(holdRef);
      tx.update(bookingRef, {
        status: "cancelled",
        cancelledAt: FieldValue.serverTimestamp(),
        cancelReason: "class_deleted",
      });
      notices.push({
        studentId: booking.studentId,
        title: String(booking.classTitle || klass.title || "クラス").slice(0, 80),
      });
    });
  }

  await classRef.update({
    status: "cancelled",
    bookedCount: 0,
    cancelledAt: FieldValue.serverTimestamp(),
    cancelledBy: user.uid,
  });

  if (klass.teacherId && klass.teacherId !== user.uid) {
    try {
      await notifyUser(klass.teacherId, {
        type: "alert",
        title: "クラスが変更されました",
        body: String(klass.title || "クラス").slice(0, 80),
        classId,
      });
    } catch (error) {
      console.error("teacher cancel notice failed", error?.message || error);
    }
  }

  for (const notice of notices) {
    try {
      await notifyUser(notice.studentId, {
        type: "booking",
        title: "クラスがキャンセルされました",
        body: notice.title,
        classId,
      });
    } catch (error) {
      console.error("deleteClass notice failed", error?.message || error);
    }
  }

  return { ok: true, refunded: notices.length };
});

exports.cancelBooking = onCall({ region: REGION }, async (request) => {
  const user = await callerUser(request);
  const bookingId = String(request.data?.bookingId || "");
  if (!/^[A-Za-z0-9_]{1,280}$/.test(bookingId)) {
    throw new HttpsError("invalid-argument", "予約IDが正しくありません。");
  }
  const policy = await ticketPolicy();
  const rules = await classPolicy();
  const refundExpires = Timestamp.fromDate(expiryForGrant(new Date(), policy.rolloverMonths));
  let cancelNotice = null;
  await db().runTransaction(async (tx) => {
    const bookingRef = db().collection("bookings").doc(bookingId);
    const bookingSnap = await tx.get(bookingRef);
    if (!bookingSnap.exists || bookingSnap.data().status !== "booked") {
      throw new HttpsError("not-found", "予約が見つかりません。");
    }
    const booking = bookingSnap.data();
    const allowed =
      booking.studentId === user.uid ||
      booking.bookedBy === user.uid ||
      booking.teacherId === user.uid ||
      user.role === "owner";
    if (!allowed) throw new HttpsError("permission-denied", "この予約は取り消せません。");
    const actorIsFamily = user.uid === booking.studentId || user.role === "parent";
    const startsAtMs = booking.startsAt?.toMillis?.() || 0;
    if (actorIsFamily && user.uid !== booking.teacherId && user.role !== "owner" && cancelBlocked(startsAtMs, Date.now(), rules)) {
      throw new HttpsError("failed-precondition", "キャンセル期限を過ぎています。");
    }
    const classRef = db().collection("classes").doc(booking.classId);
    const balanceRef = db().collection("ticketBalances").doc(booking.studentId);
    const holdRef = db().collection("slotHolds").doc(`${booking.studentId}__${booking.slotKey}`);
    const balanceSnap = await tx.get(balanceRef);
    const lots = liveLots(balanceSnap.exists ? balanceSnap.data().lots : [], Date.now());
    const refundKey = `refund-${bookingId}`;
    if (!lots.some((lot) => lot.id === refundKey)) {
      lots.push({
        id: refundKey,
        monthKey: monthKey(new Date()),
        remaining: 1,
        expiresAt: refundExpires,
      });
    }
    tx.set(balanceRef, {
      lots,
      available: availableOf(lots),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.delete(holdRef);
    tx.update(bookingRef, { status: "cancelled", cancelledAt: FieldValue.serverTimestamp() });
    tx.update(classRef, { bookedCount: FieldValue.increment(-1) });
    cancelNotice = {
      teacherId: booking.teacherId || "",
      classId: booking.classId || "",
      title: String(booking.classTitle || "クラス").slice(0, 80),
      actor: user.uid,
    };
  });
  if (cancelNotice?.teacherId && cancelNotice.actor !== cancelNotice.teacherId) {
    try {
      await notifyUser(cancelNotice.teacherId, {
        type: "booking",
        title: "予約がキャンセルされました",
        body: cancelNotice.title,
        classId: cancelNotice.classId,
      });
    } catch (error) {
      console.error("cancel notice failed", error?.message || error);
    }
  }
  return { ok: true };
});

exports.setTicketPolicy = onCall({ region: REGION }, async (request) => {
  const user = await callerUser(request);
  if (!callerIsOwner(user, request.auth.token?.email)) {
    throw new HttpsError("permission-denied", "オーナーだけが変更できます。");
  }
  const ticketsPerMonth = clampInt(request.data?.ticketsPerMonth, 2, 0, 99);
  const rolloverMonths = clampInt(request.data?.rolloverMonths, 1, 0, 36);
  await db().collection("settings").doc("ticketPolicy").set({
    ticketsPerMonth,
    rolloverMonths,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { ticketsPerMonth, rolloverMonths };
});

function isStudentAccount(role) {
  return !role || role === "user" || role === "student";
}

async function grantAll(now = new Date()) {
  const policy = await ticketPolicy();
  const users = await db().collection("users").get();
  let granted = 0;
  for (const doc of users.docs) {
    if (!isStudentAccount(doc.data().role)) continue;
    const ref = db().collection("ticketBalances").doc(doc.id);
    await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const override = snap.exists ? snap.data().monthlyOverride : undefined;
      const count = override === undefined || override === null
        ? policy.ticketsPerMonth
        : clampInt(override, policy.ticketsPerMonth, 0, 99);
      if (count <= 0) return;
      const result = grantLot(snap.exists ? snap.data().lots : [], now, count, policy.rolloverMonths);
      if (!result.granted) return;
      granted += 1;
      tx.set(ref, {
        lots: result.lots,
        available: availableOf(result.lots),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });
  }
  return { granted, ticketsPerMonth: policy.ticketsPerMonth };
}

function describeLots(lots) {
  return liveLots(lots, Date.now()).map((lot) => ({
    id: String(lot.id || ""),
    remaining: Number(lot.remaining || 0),
    expiresAt: (lot.expiresAt?.toMillis?.() ?? Number(lot.expiresAt)) || 0,
    note: String(lot.note || ""),
  }));
}

exports.adjustStudentTickets = onCall({ region: REGION }, async (request) => {
  const user = await callerUser(request);
  if (!callerIsOwner(user, request.auth.token?.email)) {
    throw new HttpsError("permission-denied", "オーナーだけが変更できます。");
  }
  const studentId = String(request.data?.studentId || "");
  if (!/^[A-Za-z0-9]{1,128}$/.test(studentId)) {
    throw new HttpsError("invalid-argument", "アカウントを選んでください。");
  }
  const student = await db().collection("users").doc(studentId).get();
  if (!student.exists) throw new HttpsError("not-found", "アカウントが見つかりません。");
  const action = String(request.data?.action || "");
  const note = String(request.data?.note || "").trim().slice(0, 80);
  const policy = await ticketPolicy();
  const noExpiry = request.data?.noExpiry === true;
  const expiresMs = Number(request.data?.expiresAt);
  const expiresAt = noExpiry
    ? Timestamp.fromDate(new Date("2099-12-31T14:59:59Z"))
    : Number.isFinite(expiresMs) && expiresMs > Date.now()
      ? Timestamp.fromMillis(expiresMs)
      : Timestamp.fromDate(expiryForGrant(new Date(), policy.rolloverMonths));
  const ref = db().collection("ticketBalances").doc(studentId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : {};
    let lots = liveLots(data.lots, Date.now());
    let monthlyOverride = data.monthlyOverride ?? null;
    if (action === "add") {
      const count = clampInt(request.data?.count, 1, 1, 500);
      lots.push({
        id: `manual-${Date.now()}`,
        monthKey: "manual",
        remaining: count,
        expiresAt,
        note,
        source: "owner",
      });
    } else if (action === "set") {
      const count = clampInt(request.data?.count, 0, 0, 500);
      lots = count === 0 ? [] : [{
        id: `manual-${Date.now()}`,
        monthKey: "manual",
        remaining: count,
        expiresAt,
        note,
        source: "owner",
      }];
    } else if (action === "clear") {
      lots = [];
    } else if (action === "remove") {
      const lotId = String(request.data?.lotId || "");
      if (!/^[\w\-:.]+$/.test(lotId)) throw new HttpsError("invalid-argument", "チケットの指定が正しくありません。");
      lots = lots.filter((lot) => lot.id !== lotId);
    } else if (action === "override") {
      monthlyOverride = request.data?.count === null || request.data?.count === ""
        ? null
        : clampInt(request.data?.count, policy.ticketsPerMonth, 0, 99);
    } else {
      throw new HttpsError("invalid-argument", "操作を選んでください。");
    }
    const payload = {
      lots,
      available: availableOf(lots),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: user.uid,
    };
    if (action === "override") {
      payload.monthlyOverride = monthlyOverride === null ? FieldValue.delete() : monthlyOverride;
    }
    tx.set(ref, payload, { merge: true });
    return {
      available: availableOf(lots),
      monthlyOverride,
      lots: describeLots(lots),
    };
  });
});

exports.adjustAllTickets = onCall({ region: REGION }, async (request) => {
  const user = await callerUser(request);
  if (!callerIsOwner(user, request.auth.token?.email)) {
    throw new HttpsError("permission-denied", "オーナーだけが変更できます。");
  }
  const action = String(request.data?.action || "");
  if (action !== "set" && action !== "clear") {
    throw new HttpsError("invalid-argument", "操作を選んでください。");
  }
  const policy = await ticketPolicy();
  const count = action === "set" ? clampInt(request.data?.count, 0, 0, 500) : 0;
  const expiresAt = Timestamp.fromDate(expiryForGrant(new Date(), policy.rolloverMonths));
  const users = await db().collection("users").get();
  let updated = 0;
  for (const doc of users.docs) {
    if (!isStudentAccount(doc.data().role)) continue;
    const ref = db().collection("ticketBalances").doc(doc.id);
    await db().runTransaction(async (tx) => {
      const lots = action === "clear" || count === 0 ? [] : [{
        id: `manual-${Date.now()}`,
        monthKey: "manual",
        remaining: count,
        expiresAt,
        note: "全員の残数",
        source: "owner",
      }];
      tx.set(ref, {
        lots,
        available: availableOf(lots),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: user.uid,
      }, { merge: true });
    });
    updated += 1;
  }
  return { updated, count };
});

exports.grantMonthlyTicketsNow = onCall({ region: REGION }, async (request) => {
  const user = await callerUser(request);
  if (!callerIsOwner(user, request.auth.token?.email)) {
    throw new HttpsError("permission-denied", "オーナーだけが実行できます。");
  }
  return grantAll(new Date());
});

exports.grantMonthlyTickets = onSchedule(
  { schedule: "0 0 1 * *", timeZone: "Asia/Tokyo", region: REGION },
  async () => grantAll(new Date())
);

exports.remindUpcomingClasses = onSchedule(
  { schedule: "every 30 minutes", timeZone: "Asia/Tokyo", region: REGION },
  async () => {
    const now = Date.now();
    const soon = now + 70 * 60 * 1000;
    const snap = await db().collection("classes").where("status", "==", "open").get();
    for (const item of snap.docs) {
      const data = item.data();
      const start = data.startsAt?.toMillis?.() || 0;
      if (data.reminderSent || !data.teacherId || start < now || start > soon) continue;
      const teacher = await db().collection("users").doc(data.teacherId).get();
      if (teacher.data()?.classReminders !== true) continue;
      await notifyUser(data.teacherId, {
        type: "alert",
        title: "まもなく授業です",
        body: String(data.title || "クラス").slice(0, 80),
        classId: item.id,
      });
      await item.ref.update({ reminderSent: true });
    }
  }
);
