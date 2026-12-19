BEGIN;

-- Run after supabase_schema.sql. The old application does not call this function.
CREATE OR REPLACE FUNCTION public.create_report_with_notifications(report jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  entry public.reports;
BEGIN
  SELECT * INTO entry FROM pg_catalog.jsonb_populate_record(NULL::public.reports, report);

  INSERT INTO public.reports (
    id, "mediaUrl", "mediaType", latitude, longitude, "userDescription", "issueType",
    description, priority, solution, "isIssuePresent", status, timestamp, area
  ) VALUES (
    entry.id, entry."mediaUrl", entry."mediaType", entry.latitude, entry.longitude,
    entry."userDescription", entry."issueType", entry.description, entry.priority, entry.solution,
    entry."isIssuePresent", entry.status, entry.timestamp, entry.area
  ) ON CONFLICT (id) DO NOTHING;

  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO public.notifications ("userId", "reportId", message, type)
  SELECT id, entry.id,
    pg_catalog.format('Báo cáo mới: %s tại %s. Mức độ ưu tiên: %s.',
      entry."issueType", entry.area, entry.priority),
    'new_report'
  FROM public.users
  WHERE status = 'active' AND (role IN ('admin', 'environment_department') OR
    (role IN ('district_manager', 'department_manager') AND area = entry.area));

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.create_report_with_notifications(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_report_with_notifications(jsonb) TO service_role;

COMMIT;
