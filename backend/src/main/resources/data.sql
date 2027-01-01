INSERT INTO events(slug,title,venue,starts_at,price_lkr)
VALUES ('campus-cup','Campus Cricket Cup','Kelaniya','2027-03-20 16:00:00+05:30',500),
       ('tech-day','Student Tech Day','Colombo','2027-04-10 09:00:00+05:30',750)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO seats(event_id,label)
SELECT e.id, 'A' || n FROM events e CROSS JOIN generate_series(1,12) AS series(n)
WHERE e.slug IN ('campus-cup','tech-day')
ON CONFLICT DO NOTHING;
