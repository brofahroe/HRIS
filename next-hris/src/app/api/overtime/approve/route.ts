import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getAuthedAdmin, getBearerToken } from "@/lib/apiAuth";
import { calculateOvertimeHours } from "@/lib/overtime";

export async function POST(request: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !supabaseServiceKey) {
      return NextResponse.json({ error: "Konfigurasi server tidak lengkap." }, { status: 500 });
    }
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

    // Hanya Admin yang boleh menyetujui/menolak permohonan lembur.
    const admin = await getAuthedAdmin(getBearerToken(request));
    if (!admin) {
      return NextResponse.json({ error: "Akses ditolak. Hanya Admin." }, { status: 403 });
    }

    const { requestId, action } = await request.json(); // action: 'approve' | 'reject'
    if (!requestId || !["approve", "reject"].includes(action)) {
      return NextResponse.json({ error: "Parameter tidak valid." }, { status: 400 });
    }

    const newStatus = action === "approve" ? "approved" : "rejected";

    // Update status permohonan
    const { data: req, error: reqErr } = await supabaseAdmin
      .from("overtime_requests")
      .update({ status: newStatus, reviewed_at: new Date().toISOString() })
      .eq("id", requestId)
      .select("id, user_id, date, status")
      .single();
    if (reqErr) throw reqErr;

    // Jika approve: update kolom overtime di tabel attendance (kalau record sudah ada)
    if (action === "approve") {
      // Ambil data absen hari itu
      const { data: att } = await supabaseAdmin
        .from("attendance")
        .select("id, check_in_time, check_out_time")
        .eq("user_id", req.user_id)
        .eq("date", req.date)
        .single();

      if (att) {
        // Hitung jam kerja aktual
        const { error: attendanceError } = await supabaseAdmin
          .from("attendance")
          .update({
            is_overtime: true,
            overtime_hours: calculateOvertimeHours(att.check_in_time, att.check_out_time),
            overtime_request_id: requestId,
          })
          .eq("id", att.id);
        if (attendanceError) throw attendanceError;
      }
    }

    return NextResponse.json({
      success: true,
      message: action === "approve" ? "Lembur disetujui." : "Permohonan lembur ditolak.",
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

