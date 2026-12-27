// One data set for every round: a year's log of a small toll bridge.
// 50,000 crossings, 50 to a page, so the log is exactly 1,000 pages of 8 kB.
export const N = 50000;
export const SETUP = `
set timezone = 'UTC';
set default_statistics_target = 200;   -- 300 x 200 > 50,000: ANALYZE reads every row, so estimates never vary
select setseed(0.42);
create table crossings(
  crossed_at timestamptz not null,
  toll       int  not null,
  paid       boolean not null,
  plate      text not null,
  vehicle    text not null,
  account    text,
  photo      text not null
) with (fillfactor = 96);
`;
export const ROWS = (from = 1, to = N, n = N) => `
insert into crossings
select
  timestamptz '2025-01-01 00:00+00' + (d + f + 0.12 * sin(2*pi()*f)) * interval '1 day',
  case vehicle when 'bus' then 900 when 'car' then 300 when 'van' then 450 when 'truck' then 1200 when 'motorbike' then 150 else 0 end,
  not (g > ${n} * 0.98 and u < 0.5),
  plate, vehicle, account,
  substr(repeat(md5(g::text), 4), 1, 100 - length(vehicle) - coalesce(length(account), 0))
from (
  select g, u,
    floor((g-1)*365.0/${n})::float8 as d, ((g-1)*365.0/${n} - floor((g-1)*365.0/${n}))::float8 as f,
    case when k < 0.08 then 'bus' when p < 7830 then 'car' when p < 8420 then 'van' when p < 8910 then 'truck' when p < 8990 then 'motorbike' else 'ambulance' end as vehicle,
    case when k < 0.08 then 'BUS7001'
         else chr(65+(p*7)%26)||chr(65+(p*11)%26)||lpad(((p*7919)%1000)::text,3,'0')||chr(65+(p*17)%26)||chr(65+(p*23)%26) end as plate,
    case when k < 0.08 or p % 5 > 1 then null
         when w < 0.5 then mail when w < 0.8 then initcap(mail) else upper(mail) end as account
  from (
    select g, random() as k, (random()*9000)::int as p, random() as u, random() as w
    from generate_series(${from}, ${to}) g offset 0
  ) r, lateral (select
    (array['aisha','ben','chen','dara','ella','farid','grace','hana','ivan','jamal','kira','leo','mina','noah','omar','priya','rosa','sam','tara','yusuf'])[1+p%20]
    || '.' ||
    (array['abbott','baker','cole','dunn','ellis','fox','gray','hale','irwin','jones','khan','lane','marsh','noor','owen','park','quinn','reed','shaw','tan'])[1+(p/20)%20]
    || (p/400)::text || '@example.com' as mail) m
) s order by g;
`;
export const DATA = (n = N) => SETUP + ROWS(1, n, n);
