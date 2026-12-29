import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getAuthedUser, getBearerToken } from "@/lib/apiAuth";
import { calculateOvertimeHours } from "@/lib/overtime";
import { findClosestOffice, MAX_RADIUS_METERS } from "@/lib/officeLocations";

function normalizeNotes(prevNotes: string | null | undefined, totalHours: number | null) {
  let base = prevNotes || '';
  base = base.replace(/\bTotalJam:\s*[\d.]+\s*/g, '').trim();
  if (totalHours === null) return base;
  const suffix = `TotalJam: ${totalHours}`;
  return base ? `${base} ${suffix}` : suffix;
}

export async function POST(request: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseServiceKey) {
      console.error("Konfigurasi server tidak lengkap: NEXT_PUBLIC_SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum diset.");
      return NextResponse.json({ error: "Konfigurasi server tidak lengkap. Hubungi administrator." }, { status: 500 });
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

    const authedUser = await getAuthedUser(getBearerToken(request));
    if (!authedUser) {
      return NextResponse.json({ error: "Tidak terautentikasi. Silakan login ulang." }, { status: 401 });
    }

    const body = await request.json();
    const { lat, lng, photoBase64, workUpdate } = body;
    const userId = authedUser.id;

    if (!lat || !lng) {
      return NextResponse.json({ error: "Data koordinat tidak lengkap" }, { status: 400 });
    }

    // Validasi Jarak Lokasi (radius maksimal 50m)
    const { minDistance, closestOffice, isWithinRadius } = findClosestOffice(lat, lng);

    if (!isWithinRadius) {
      return NextResponse.json({
        error: `Anda berada di luar radius kantor ${MAX_RADIUS_METERS} meter (Galeri & Sanggar)`,
        distance: `${(minDistance * 1000).toFixed(0)} meter dari ${closestOffice}`
      }, { status: 403 });
    }

    const WIB_OFFSET_HOURS = 7;
    const checkOutTime = new Date();
    const wibNow = new Date(checkOutTime.getTime() + WIB_OFFSET_HOURS * 60 * 60 * 1000);
    const todayStr = wibNow.toISOString().slice(0, 10); // tanggal WIB

    const { data: existing, error: findError } = await supabaseAdmin
      .from('attendance')
      .select('id, check_in_time, notes, is_overtime, overtime_request_id')
      .eq('user_id', userId)
      .eq('date', todayStr)
      .single();

    if (findError || !existing) {
      return NextResponse.json(
        { error: "Absensi masuk tidak ditemukan untuk hari ini. Check-in terlebih dahulu." },
        { status: 404 }
      );
    }

    const { data: current, error: currentErr } = await supabaseAdmin
      .from('attendance')
      .select('check_out_time')
      .eq('id', existing.id)
      .single();

    if (currentErr) throw currentErr;
    if (current?.check_out_time) {
      return NextResponse.json({ error: "Anda sudah melakukan Check-Out hari ini." }, { status: 409 });
    }

    let totalHours = null;
    if (existing.check_in_time) {
      const ms = checkOutTime.getTime() - new Date(existing.check_in_time).getTime();
      if (ms > 0) totalHours = Math.round((ms / (1000 * 60 * 60)) * 100) / 100;
    }

    let photoUrl = null;
    if (typeof photoBase64 === "string" && photoBase64.startsWith("data:image/")) {
      try {
        const match = photoBase64.match(/^data:(image\/[a-zA-Z0-9.+_-]+);base64,(.+)$/);
        if (match) {
          const contentType = match[1];
          const base64Data = match[2];
          const buffer = Buffer.from(base64Data, "base64");

          // Pastikan buffer valid dan bukan corrupt/kosong (minimal 500 byte)
          if (buffer.length > 500) {
            await supabaseAdmin.storage.createBucket("attendance", { public: true });
            const ext = contentType.includes("png") ? "png" : "jpg";
            const fileName = `${userId}_${todayStr}_checkout_${Date.now()}.${ext}`;

            const { error: uploadError } = await supabaseAdmin
              .storage
              .from("attendance")
              .upload(fileName, buffer, { contentType, upsert: true });

            if (!uploadError) {
              const { data: publicUrlData } = supabaseAdmin.storage
                .from("attendance")
                .getPublicUrl(fileName);
              photoUrl = publicUrlData.publicUrl;
            }
          }
        }
      } catch (storageErr) {
        console.error("Gagal upload foto checkout:", storageErr);
      }
    }

    const notes = normalizeNotes(existing.notes, totalHours);
    const isOvertime = existing.is_overtime || !!existing.overtime_request_id;

    const { data, error } = await supabaseAdmin
      .from('attendance')
      .update({
        check_out_time: checkOutTime.toISOString(),
        check_out_lat: lat,
        check_out_lng: lng,
        check_out_photo: photoUrl,
        notes: notes,
        work_update: workUpdate ? workUpdate.trim() : null,
        ...(isOvertime ? { is_overtime: true, overtime_hours: calculateOvertimeHours(existing.check_in_time, checkOutTime) } : {}),
      })
      .eq('id', existing.id)
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({
      success: true,
      message: `Berhasil Check-Out! Total jam kerja: ${totalHours !== null ? totalHours + ' jam' : '-'}`,
      data
    });

  } catch (error: any) {
    console.error("Check-out Error:", error);
    return NextResponse.json({ error: `Kesalahan: ${error.message || JSON.stringify(error)}` }, { status: 500 });
  }
}

