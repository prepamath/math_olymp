-- Suivi par élève, réservé au prof. Le calcul est fait ici car l'API ne renvoie
-- qu'un nombre limité de lignes par requête, ce qui fausserait les totaux.
create or replace function public.suivi_eleves()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not public.est_prof() then raise exception 'Réservé au professeur'; end if;

  return (
    with eleves as (
      select id, split_part(email, '@', 1) as identifiant
      from auth.users
      where email not in (select email from private.profs)
    ),
    tentatives as (
      select r.user_id, r.question_id, r.est_correct, r.created_at,
             row_number() over (partition by r.user_id, r.question_id order by r.created_at, r.id) as rang
      from public.reponses_eleves r
      join eleves e on e.id = r.user_id
    ),
    -- "essais" s'arrête à la première réussite : les entraînements suivants ne comptent pas
    par_exo as (
      select user_id, question_id,
             bool_or(est_correct) as reussi,
             coalesce(min(rang) filter (where est_correct), max(rang))::int as essais,
             max(created_at) as derniere
      from tentatives
      group by user_id, question_id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id,
      'identifiant', e.identifiant,
      'exos', coalesce((
        select jsonb_object_agg(p.question_id, jsonb_build_object(
          'reussi', p.reussi, 'essais', p.essais, 'derniere', p.derniere))
        from par_exo p where p.user_id = e.id
      ), '{}'::jsonb)
    ) order by e.identifiant), '[]'::jsonb)
    from eleves e
  );
end;
$function$;

revoke execute on function public.suivi_eleves() from public, anon;
grant execute on function public.suivi_eleves() to authenticated;
