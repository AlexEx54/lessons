-- The first lessons of the landing page, so that it is not empty until an admin chooses others from the library menu.
-- The latest mark comes first on the page: every three lessons below are one page of the carousel.
WITH picks (id, marked_at) AS (VALUES
  ('8842df9c-e9ea-44d6-912d-9850d7cc3948', '2027-01-02T12:00:06.000Z'), -- Alien Food Delivery, 9–11, A1
  ('81acc876-7008-4b14-8947-dd47b5907520', '2027-01-02T12:00:05.000Z'), -- Mythbusters, 12–14, A2
  ('51e2b918-1d61-4baa-8e19-79e836d883e3', '2027-01-02T12:00:04.000Z'), -- Where in the World?, 15–18, B1
  ('c38b812c-71a1-4395-91f0-f70f8c9b4cc8', '2027-01-02T12:00:03.000Z'), -- The Supermarket Quest, 9–11, A2
  ('806b5116-c91a-46a4-81af-31d5c9214e0f', '2027-01-02T12:00:02.000Z'), -- Space exploration, 12–14, B1
  ('f767df66-7cdc-4165-900a-33012ecccbd1', '2027-01-02T12:00:01.000Z')  -- Global Issues, 15–18, B2
)
UPDATE library_lessons SET showcased_at = picks.marked_at, shared_at = picks.marked_at
FROM picks WHERE picks.id = library_lessons.id;
