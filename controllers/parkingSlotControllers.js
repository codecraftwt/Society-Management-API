
const { ParkingSlot, ParkingCategory, Flat, Block, Floor, HouseHoldMember, User, Vehicle, ParkingRequest } = require("../models");
const FlatMembership = require("../models/FlatMembership");
const { Op }         = require("sequelize");
const { sanitizeText, isPositiveNumber } = require("../utils/validation");


/* ── helper ── */
const resolveTargetSocietyId = (req) => {
  const isSuperAdmin = req.user?.role === "SUPER_ADMIN" || req.user?.activeRole === "SUPER_ADMIN";
  if (!isSuperAdmin) return req.user?.society_id || null;
  const raw = req.body?.society_id || req.headers?.["x-society-id"] || req.query?.society_id;
  if (!raw || raw === "ALL" || raw === "null" || raw === "undefined") return null;
  const parsed = parseInt(raw, 10);
  return isNaN(parsed) ? null : parsed;
};

const getPrimaryResidentId = async (userId) => {
  const flat = await Flat.findOne({ where: { resident_id: userId } });
  if (flat) return flat.resident_id;
  const member = await HouseHoldMember.findOne({ where: { user_id: userId } });
  if (member) {
    const f = await Flat.findByPk(member.flat_id);
    if (f) return f.resident_id;
  }
  return userId;
};


/* ═══════════════════════════════════════════
   1️⃣  CREATE PARKING SLOTS  (SOCIETY_ADMIN)
═══════════════════════════════════════════ */
const createParkingSlots = async (req, res) => {
  try {
    const { prefix, start_number, count, vehicle_type, parking_floor, wing, parking_category_id } = req.body;
    const targetSocietyId = resolveTargetSocietyId(req);

    if (!targetSocietyId) {
      return res.status(400).json({ message: "society_id is required" });
    }

    let resolvedCategoryId = null;
    if (parking_category_id !== undefined && parking_category_id !== null && parking_category_id !== "") {
      const cat = await ParkingCategory.findByPk(parking_category_id);
      if (!cat || Number(cat.society_id) !== Number(targetSocietyId)) {
        return res.status(400).json({ message: "Selected parking category does not belong to this society." });
      }
      if (!cat.is_active) {
        return res.status(400).json({ message: "Selected parking category is inactive." });
      }
      resolvedCategoryId = cat.id;
    }

    const cleanPrefix = sanitizeText(prefix);
    if (!cleanPrefix || !start_number || !count || !vehicle_type) {
      return res.status(400).json({ message: "All fields are required" });
    }
    const normalizedPrefix = cleanPrefix.replace(/[-_\s]+$/, "");
    if (!normalizedPrefix) {
      return res.status(400).json({ message: "A valid slot prefix is required" });
    }
    if (!["CAR", "BIKE"].includes(vehicle_type)) {
      return res.status(400).json({ message: "Vehicle type must be CAR or BIKE" });
    }
    const startNum = Number(start_number);
    const countNum = Number(count);
    if (!Number.isInteger(startNum) || startNum < 0) {
      return res.status(400).json({ message: "start_number must be a non-negative integer." });
    }
    if (!Number.isInteger(countNum) || countNum < 1) {
      return res.status(400).json({ message: "count must be a positive integer." });
    }

    const cleanWing = wing ? sanitizeText(wing) : null;

    const slotsToCreate = [];

    for (let i = 0; i < count; i++) {
      const slotNumber = `${normalizedPrefix}-${startNum + i}`;

      const existing = await ParkingSlot.findOne({
        where: {
          society_id:  targetSocietyId,
          slot_number: slotNumber,
        },
      });

      if (!existing) {
        slotsToCreate.push({
          society_id:          targetSocietyId,
          slot_number:         slotNumber,
          vehicle_type,
          parking_floor:       parking_floor || null,
          wing:                cleanWing,
          parking_category_id: resolvedCategoryId,
          status:              "AVAILABLE",
        });
      }
    }

    if (slotsToCreate.length === 0) {
      return res.status(400).json({ message: "All slots already exist" });
    }

    await ParkingSlot.bulkCreate(slotsToCreate);

    res.status(201).json({
      message: `${slotsToCreate.length} parking slots created successfully`,
    });
  } catch (err) {
    console.error("CREATE SLOT ERROR:", err);
    res.status(500).json({ message: "Server Error" });
  }
};


/* ═══════════════════════════════════════════
   2️⃣  GET PARKING SLOTS — PAGINATED  (GUARD + ADMIN)
═══════════════════════════════════════════ */
const getParkingSlots = async (req, res) => {
  try {
    const page         = Math.max(1,    parseInt(req.query.page)   || 1);
    const limit        = Math.min(1000, parseInt(req.query.limit)  || 20);
    const offset       = (page - 1) * limit;
    const search       = req.query.search?.trim() || "";
    const vehicleType  = req.query.vehicle_type  || "ALL";
    const statusFilter = req.query.status        || "ALL";
    const parkingType  = req.query.parking_type || "ALL";
    const parkingCategoryId = req.query.parking_category_id ? parseInt(req.query.parking_category_id, 10) : null;
    const wingFilter   = req.query.wing;
    const flatIdFilter = req.query.flat_id ? parseInt(req.query.flat_id, 10) : null;

    const targetSocietyId = resolveTargetSocietyId(req);

    const baseWhere = targetSocietyId ? { society_id: targetSocietyId } : {};
    const where     = { ...baseWhere };

    if (vehicleType !== "ALL") where.vehicle_type = vehicleType;
    if (statusFilter !== "ALL") where.status = statusFilter;
    if (parkingType !== "ALL") where.parking_type = parkingType;
    if (parkingCategoryId && !isNaN(parkingCategoryId)) where.parking_category_id = parkingCategoryId;
    if (wingFilter && wingFilter !== "ALL") where.wing = wingFilter;
    if (flatIdFilter && !isNaN(flatIdFilter)) where.flat_id = flatIdFilter;

    if (search) {
      const cleanSearch = search.replace(/[\s\-_]+/g, "");

      // Find vehicles in this society matching vehicle number (with spaces, without spaces) or vehicle name
      const vehicleConditions = [
        { vehicle_number: { [Op.like]: `%${search}%` } },
        { vehicle_name:   { [Op.like]: `%${search}%` } },
      ];
      if (cleanSearch && cleanSearch !== search) {
        vehicleConditions.push({ vehicle_number: { [Op.like]: `%${cleanSearch}%` } });
      }

      const matchedVehicles = await Vehicle.findAll({
        where: {
          ...(targetSocietyId ? { society_id: targetSocietyId } : {}),
          [Op.or]: vehicleConditions,
        },
        attributes: ["id", "parking_slot_id", "flat_id", "resident_id"],
      });

      const slotIdsFromVehicle     = matchedVehicles.map((v) => v.parking_slot_id).filter(Boolean);
      const flatIdsFromVehicle     = matchedVehicles.map((v) => v.flat_id).filter(Boolean);
      const residentIdsFromVehicle = matchedVehicles.map((v) => v.resident_id).filter(Boolean);

      const orConditions = [
        { slot_number:                { [Op.like]: `%${search}%` } },
        { parking_floor:              { [Op.like]: `%${search}%` } },
        { wing:                       { [Op.like]: `%${search}%` } },
        { "$Flat.flat_number$":       { [Op.like]: `%${search}%` } },
        { "$resident.name$":          { [Op.like]: `%${search}%` } },
        { "$Vehicle.vehicle_number$": { [Op.like]: `%${search}%` } },
        { "$Vehicle.vehicle_name$":   { [Op.like]: `%${search}%` } },
      ];

      if (cleanSearch && cleanSearch !== search) {
        orConditions.push(
          { slot_number:                { [Op.like]: `%${cleanSearch}%` } },
          { "$Vehicle.vehicle_number$": { [Op.like]: `%${cleanSearch}%` } }
        );
      }

      if (slotIdsFromVehicle.length > 0) {
        orConditions.push({ id: { [Op.in]: slotIdsFromVehicle } });
      }
      if (flatIdsFromVehicle.length > 0) {
        orConditions.push({ flat_id: { [Op.in]: flatIdsFromVehicle } });
      }
      if (residentIdsFromVehicle.length > 0) {
        orConditions.push({ resident_id: { [Op.in]: residentIdsFromVehicle } });
      }

      where[Op.or] = orConditions;
    }

    const include = [
      {
        model: Flat,
        attributes: ["id", "flat_number"],
        include: [{ model: Block, attributes: ["id", "name"], required: false }],
        required: false,
      },
      { model: ParkingCategory, as: "parkingCategory", attributes: ["id", "name", "is_active"], required: false },
      { model: User, as: "resident", attributes: ["id", "name", "email", "phone"], required: false },
      {
        model: Vehicle,
        as: "Vehicle",
        attributes: ["id", "vehicle_number", "vehicle_name", "vehicle_type", "flat_id", "resident_id"],
        include: [
          { model: Flat, attributes: ["id", "flat_number"], required: false },
          { model: User, attributes: ["id", "name", "email", "phone"], required: false },
        ],
        required: false,
      },
    ];

    const { count, rows: slots } = await ParkingSlot.findAndCountAll({
      where,
      include,
      order: [["slot_number", "ASC"]],
      limit,
      offset,
      subQuery: false,
      distinct: true,
    });

    // Visitor parking uses the slot directly while the guest is inside. It has
    // no resident_id/flat_id, so enrich the slot response from the active
    // visitor parking request for the admin panel.
    const visitorRequests = await ParkingRequest.findAll({
      where: {
        ...(targetSocietyId ? { society_id: targetSocietyId } : {}),
        parking_type: "VISITOR",
        status: "APPROVED",
        assigned_spot: { [Op.ne]: null },
      },
      attributes: ["id", "assigned_spot", "guest_name", "vehicle_number", "vehicle_type", "flat_id", "expected_arrival"],
      order: [["createdAt", "DESC"]],
    });
    const visitorBySpot = {};
    visitorRequests.forEach((request) => {
      if (!visitorBySpot[request.assigned_spot]) visitorBySpot[request.assigned_spot] = request.toJSON();
    });

    // Fallback: If slots are assigned to flat/resident but don't have direct Vehicle.parking_slot_id, resolve from flat/resident
    const missingFlatIds = slots.filter((s) => !s.Vehicle && s.flat_id).map((s) => s.flat_id);
    let fallbackVehiclesMap = {};
    if (missingFlatIds.length > 0) {
      const extraVehicles = await Vehicle.findAll({
        where: {
          ...(targetSocietyId ? { society_id: targetSocietyId } : {}),
          flat_id: { [Op.in]: missingFlatIds },
        },
        attributes: ["id", "vehicle_number", "vehicle_name", "vehicle_type", "flat_id", "resident_id"],
      });
      extraVehicles.forEach((v) => {
        if (!fallbackVehiclesMap[v.flat_id]) {
          fallbackVehiclesMap[v.flat_id] = v;
        }
      });
    }

    const mapSlot = (s) => {
      const j = s.toJSON();
      const resolvedFlatNumber =
        j.Flat?.flat_number || j.Vehicle?.Flat?.flat_number || (j.flat_number ? j.flat_number : null);
      const resolvedResident = j.resident
        ? { id: j.resident.id, name: j.resident.name, email: j.resident.email, phone: j.resident.phone }
        : j.Vehicle?.User
        ? { id: j.Vehicle.User.id, name: j.Vehicle.User.name, email: j.Vehicle.User.email, phone: j.Vehicle.User.phone }
        : null;

      const resolvedVehicle = j.Vehicle || (j.flat_id ? fallbackVehiclesMap[j.flat_id] : null);

      const visitor = j.status !== "AVAILABLE" ? visitorBySpot[j.slot_number] : null;
      return {
        id:            j.id,
        society_id:    j.society_id,
        slot_number:   j.slot_number,
        parking_floor: j.parking_floor,
        wing:          j.wing || j.Flat?.Block?.name || null,
        vehicle_type:  j.vehicle_type,
        status:        j.status,
        parking_type:  j.parking_type,
        flat_id:       j.flat_id || resolvedVehicle?.flat_id || null,
        resident_id:   j.resident_id || resolvedVehicle?.resident_id || null,
        flat_number:   resolvedFlatNumber,
        resident:      resolvedResident,
        vehicle: resolvedVehicle
          ? {
              id:             resolvedVehicle.id,
              vehicle_number: resolvedVehicle.vehicle_number,
              vehicle_name:   resolvedVehicle.vehicle_name,
              vehicle_type:   resolvedVehicle.vehicle_type,
            }
          : null,
        visitor: visitor ? {
          id: visitor.id,
          guest_name: visitor.guest_name,
          vehicle_number: visitor.vehicle_number,
          vehicle_type: visitor.vehicle_type,
          flat_id: visitor.flat_id,
          expected_arrival: visitor.expected_arrival,
        } : null,
      };
    };

    const [
      totalAll,
      totalCars,
      totalBikes,
      totalAvailable,
      totalOccupied,
    ] = await Promise.all([
      ParkingSlot.count({ where: baseWhere }),
      ParkingSlot.count({ where: { ...baseWhere, vehicle_type: "CAR"  } }),
      ParkingSlot.count({ where: { ...baseWhere, vehicle_type: "BIKE" } }),
      ParkingSlot.count({ where: { ...baseWhere, status: "AVAILABLE"  } }),
      ParkingSlot.count({ where: { ...baseWhere, status: { [Op.ne]: "AVAILABLE" } } }),
    ]);

    res.json({
      data: slots.map(mapSlot),
      pagination: {
        currentPage: page,
        totalPages:  Math.ceil(count / limit),
        totalItems:  count,
        limit,
      },
      stats: {
        total:     totalAll,
        cars:      totalCars,
        bikes:     totalBikes,
        available: totalAvailable,
        occupied:  totalOccupied,
      },
    });
  } catch (err) {
    console.error("GET SLOT ERROR:", err);
    res.status(500).json({ message: "Server Error" });
  }
};


/* ═══════════════════════════════════════════
   3️⃣  GET AVAILABLE SLOTS BY VEHICLE TYPE  (GUARD + ADMIN picker)
   → Only returns status=AVAILABLE slots
   → Route: GET /parking-slots/available?vehicle_type=CAR
═══════════════════════════════════════════ */
const getAvailableSlots = async (req, res) => {
  try {
    const { vehicle_type } = req.query;
    const targetSocietyId = resolveTargetSocietyId(req);

    const where = {
      ...(targetSocietyId ? { society_id: targetSocietyId } : {}),
      status: "AVAILABLE",
    };

    if (vehicle_type && vehicle_type !== "ALL") {
      where.vehicle_type = vehicle_type;
    }

    const slots = await ParkingSlot.findAll({
      where,
      order: [["slot_number", "ASC"]],
    });

    res.json(slots);
  } catch (err) {
    console.error("GET AVAILABLE SLOTS ERROR:", err);
    res.status(500).json({ message: "Server Error" });
  }
};


/* ═══════════════════════════════════════════
   4️⃣  DELETE SLOT  (ADMIN only)
═══════════════════════════════════════════ */
const deleteParkingSlot = async (req, res) => {
  try {
    const isSuperAdmin = req.user.role === "SUPER_ADMIN" || req.user.activeRole === "SUPER_ADMIN";
    const targetSocietyId = resolveTargetSocietyId(req);
    const where = { id: req.params.id };
    if (!isSuperAdmin && targetSocietyId) where.society_id = targetSocietyId;

    const slot = await ParkingSlot.findOne({ where });
    if (!slot) return res.status(404).json({ message: "Slot not found" });

    await slot.destroy();
    res.json({ message: "Parking slot deleted" });
  } catch (err) {
    console.error("DELETE SLOT ERROR:", err);
    res.status(500).json({ message: "Server Error" });
  }
};


/* ═══════════════════════════════════════════
   4b️⃣  UPDATE SLOT  (ADMIN only)
   → Edits slot_number / parking_floor / vehicle_type / parking_type
   → Route: PUT /parking-slots/:id
═══════════════════════════════════════════ */
const updateParkingSlot = async (req, res) => {
  try {
    const { slot_number, parking_floor, vehicle_type, parking_type } = req.body;

    if (!slot_number || !vehicle_type) {
      return res.status(400).json({ message: "Slot number and vehicle type are required" });
    }

    const isSuperAdmin = req.user.role === "SUPER_ADMIN" || req.user.activeRole === "SUPER_ADMIN";
    const targetSocietyId = resolveTargetSocietyId(req);
    const where = { id: req.params.id };
    if (!isSuperAdmin && targetSocietyId) where.society_id = targetSocietyId;

    const slot = await ParkingSlot.findOne({ where });

    if (!slot) return res.status(404).json({ message: "Slot not found" });

    if (vehicle_type !== "CAR" && vehicle_type !== "BIKE") {
      return res.status(400).json({ message: "Vehicle type must be CAR or BIKE" });
    }

    const trimmed = String(slot_number).trim();
    if (trimmed !== slot.slot_number) {
      const dup = await ParkingSlot.findOne({
        where: {
          society_id:  slot.society_id,
          slot_number: trimmed,
          id:          { [Op.ne]: slot.id },
        },
      });
      if (dup) return res.status(409).json({ message: `Slot "${trimmed}" already exists` });
    }

    slot.slot_number   = trimmed;
    slot.parking_floor = parking_floor || null;
    slot.vehicle_type  = vehicle_type;
    if (parking_type === "DEFAULT" || parking_type === "EXTRA") {
      slot.parking_type = parking_type;
    }
    if (req.body.wing !== undefined) {
      slot.wing = req.body.wing ? sanitizeText(req.body.wing) : null;
    }

    if (req.body.parking_category_id !== undefined) {
      if (req.body.parking_category_id === null || req.body.parking_category_id === "" || req.body.parking_category_id === "null") {
        slot.parking_category_id = null;
      } else {
        const cat = await ParkingCategory.findByPk(req.body.parking_category_id);
        if (!cat || Number(cat.society_id) !== Number(slot.society_id)) {
          return res.status(400).json({ message: "Selected parking category does not belong to this society." });
        }
        if (!cat.is_active && Number(cat.id) !== Number(slot.parking_category_id)) {
          return res.status(400).json({ message: "Selected parking category is inactive." });
        }
        slot.parking_category_id = cat.id;
      }
    }

    if (req.body.flat_id !== undefined) {
      if (req.body.flat_id === null || req.body.flat_id === "" || req.body.flat_id === "null") {
        slot.flat_id = null;
        if (slot.status === "ASSIGNED" && !slot.resident_id) {
          slot.status = "AVAILABLE";
        }
      } else {
        const targetFlatId = parseInt(req.body.flat_id, 10);
        if (!isNaN(targetFlatId) && targetFlatId > 0) {
          slot.flat_id = targetFlatId;
          if (slot.status === "AVAILABLE") {
            slot.status = "ASSIGNED";
          }
        }
      }
    }

    await slot.save();

    res.json({ message: "Parking slot updated", slot });
  } catch (err) {
    console.error("UPDATE SLOT ERROR:", err);
    res.status(500).json({ message: "Server Error" });
  }
};


/* ═══════════════════════════════════════════
   5️⃣  REVOKE SLOT ASSIGNMENT  (ADMIN only)
   → Resets slot to AVAILABLE and clears flat/resident
═══════════════════════════════════════════ */
const revokeSlotAssignment = async (req, res) => {
  try {
    const { slot_id } = req.body || {};
    if (!slot_id) {
      return res.status(400).json({ message: "slot_id is required" });
    }
    const isSuperAdmin = req.user.role === "SUPER_ADMIN" || req.user.activeRole === "SUPER_ADMIN";
    const targetSocietyId = resolveTargetSocietyId(req);
    const where = { id: slot_id };
    if (!isSuperAdmin && targetSocietyId) where.society_id = targetSocietyId;

    const slot = await ParkingSlot.findOne({ where });

    if (!slot) return res.status(404).json({ message: "Slot not found" });

    slot.status       = "AVAILABLE";
    slot.flat_id      = null;
    slot.resident_id  = null;
    slot.parking_type = "DEFAULT";
    await slot.save();

    // Also unlink any vehicles pointing to this slot
    await Vehicle.update(
      { parking_slot_id: null },
      { where: { parking_slot_id: slot_id } }
    );

    res.json({ message: "Slot assignment revoked", slot });
  } catch (err) {
    console.error("REVOKE FLAT SLOT ERROR:", err);
    res.status(500).json({ message: "Server Error" });
  }
};


/* ═══════════════════════════════════════════
   6️⃣  GET MY ALLOCATED SLOTS  (RESIDENT / OWNER)
   → Single query with JOINs — no N+1 loops
   → parking_type (DEFAULT/EXTRA) from ParkingSlot row
   → Linked vehicle joined directly (LEFT JOIN vehicles)
   → Flat + Floor + Block joined in one shot
   → Route: GET /parking-slots/my-slots
═══════════════════════════════════════════ */
// const getMyAllocatedSlots = async (req, res) => {
//   try {
//     const userId = req.user.id;
//     const societyId = req.user.society_id;

//     const primaryResidentId = await getPrimaryResidentId(userId);

//     /* 1️⃣ Collect flat IDs */
//     const [memberships, directFlat] = await Promise.all([
//       FlatMembership.findAll({
//         where: { user_id: primaryResidentId, is_current: true },
//         attributes: ["flat_id"],
//       }),

//       Flat.findOne({
//         where: { resident_id: primaryResidentId },
//         attributes: ["id"],
//       }),
//     ]);

//     const flatIdSet = new Set(memberships.map((m) => m.flat_id));

//     if (directFlat) {
//       flatIdSet.add(directFlat.id);
//     }

//     const flatIds = [...flatIdSet];

//     if (flatIds.length === 0) {
//       return res.json({
//         slots: [],
//         flats: [],
//       });
//     }

//     /* 2️⃣ Fetch all allocated slots */
//     const slots = await ParkingSlot.findAll({
//       where: {
//         flat_id: { [Op.in]: flatIds },
//         society_id: societyId,
//       },

//       attributes: [
//         "id",
//         "slot_number",
//         "vehicle_type",
//         "parking_floor",
//         "parking_type",
//         "status",
//         "flat_id",
//       ],

//       include: [
//         {
//           model: Vehicle,
//           as: "Vehicle",
//           required: false,

//           attributes: [
//             "id",
//             "vehicle_number",
//             "vehicle_name",
//             "vehicle_type",
//           ],

//           where: {
//             society_id: societyId,
//           },
//         },

//         {
//           model: Flat,
//           as: "Flat",
//           required: false,

//           attributes: [
//             "id",
//             "flat_number",
//             "floor_id",
//             "flat_type",
//           ],

//           include: [
//             {
//               model: Floor,
//               required: false,

//               attributes: [
//                 "id",
//                 "floor_number",
//               ],

//               include: [
//                 {
//                   model: Block,
//                   required: false,
//                   attributes: ["id", "name"],
//                 },
//               ],
//             },

//             {
//               model: Block,
//               required: false,
//               attributes: ["id", "name"],
//             },
//           ],
//         },
//       ],

//       order: [
//         [
//           require("sequelize").literal(`
//             CASE
//               WHEN ParkingSlot.parking_type = 'DEFAULT' THEN 0
//               ELSE 1
//             END
//           `),
//           "ASC",
//         ],

//         ["slot_number", "ASC"],
//       ],
//     });

//     /* 3️⃣ Shape response */
//     const enrichedSlots = slots.map((slot) => {
//       const s = slot.toJSON();

//       const vehicle = s.Vehicle || null;
//       const flat = s.Flat || null;

//       return {
//         id: s.id,

//         slot_number: s.slot_number,

//         parking_floor: s.parking_floor,

//         vehicle_type: s.vehicle_type,

//         parking_type: s.parking_type, // DEFAULT / EXTRA

//         status: s.status,

//         flat_id: s.flat_id,

//         is_occupied: !!vehicle,

//         flat: flat
//           ? {
//               id: flat.id,
//               flat_number: flat.flat_number,
//               floor_id: flat.floor_id,
//               flat_type: flat.flat_type,

//               block_name:
//                 flat.Floor?.Block?.name ||
//                 flat.Block?.name ||
//                 null,

//               floor_number:
//                 flat.Floor?.floor_number ?? null,
//             }
//           : null,

//         linked_vehicle: vehicle
//           ? {
//               id: vehicle.id,
//               vehicle_number: vehicle.vehicle_number,
//               vehicle_name: vehicle.vehicle_name,
//               vehicle_type: vehicle.vehicle_type,
//             }
//           : null,
//       };
//     });

//     /* 4️⃣ Flat list */
//     const flats = await Flat.findAll({
//       where: {
//         id: { [Op.in]: flatIds },
//       },

//       attributes: [
//         "id",
//         "flat_number",
//         "floor_id",
//         "block_id",
//         "flat_type",
//       ],

//       include: [
//         {
//           model: Floor,
//           required: false,

//           attributes: [
//             "id",
//             "floor_number",
//           ],

//           include: [
//             {
//               model: Block,
//               required: false,
//               attributes: ["id", "name"],
//             },
//           ],
//         },

//         {
//           model: Block,
//           required: false,
//           attributes: ["id", "name"],
//         },
//       ],
//     });

//     const flatList = flats.map((f) => ({
//       id: f.id,

//       flat_number: f.flat_number,

//       floor_id: f.floor_id,

//       flat_type: f.flat_type,

//       block_name:
//         f.Floor?.Block?.name ||
//         f.Block?.name ||
//         null,

//       floor_number:
//         f.Floor?.floor_number ?? null,
//     }));

//     return res.json({
//       slots: enrichedSlots,
//       flats: flatList,
//     });

//   } catch (err) {
//     console.error("GET MY SLOTS ERROR:", err);

//     return res.status(500).json({
//       message: "Server Error",
//     });
//   }
// };

const getMyAllocatedSlots = async (req, res) => {
  try {
    const userId    = req.user.id;
    const societyId = req.user.society_id;

    const primaryResidentId = await getPrimaryResidentId(userId);

    /* 1️⃣ Collect flat IDs strictly scoped to the active society */
    const { getUserAuthorizedFlatIds } = require("../utils/accessHelpers");
    const flatIds = await getUserAuthorizedFlatIds(primaryResidentId, societyId);

    if (flatIds.length === 0) return res.json({ slots: [], flats: [] });

    /* 2️⃣ Fetch allocated slots
          — DEFAULT slots: always show (flat_id is permanent)
          — EXTRA slots:   only show when ASSIGNED (flat_id set + vehicle linked)
                           when freed, flat_id=null so they won't appear here    */
    const slots = await ParkingSlot.findAll({
      where: {
        society_id: societyId,
        [Op.or]: [
          { flat_id: { [Op.in]: flatIds } },
          { resident_id: userId },
          { resident_id: primaryResidentId },
        ],
      },
      attributes: [
        "id", "slot_number", "vehicle_type",
        "parking_floor", "parking_type", "status", "flat_id",
      ],
      include: [
        {
          model:      Vehicle,
          as:         "Vehicle",
          required:   false,
          attributes: ["id", "vehicle_number", "vehicle_name", "vehicle_type"],
          where:      { society_id: societyId },
        },
        {
          model:      Flat,
          as:         "Flat",
          required:   false,
          attributes: ["id", "flat_number", "floor_id", "flat_type"],
          include: [
            {
              model:      Floor,
              required:   false,
              attributes: ["id", "floor_number"],
              include: [{ model: Block, required: false, attributes: ["id", "name"] }],
            },
            { model: Block, required: false, attributes: ["id", "name"] },
          ],
        },
      ],
      order: [
        [require("sequelize").literal(
          `CASE WHEN ParkingSlot.parking_type = 'DEFAULT' THEN 0 ELSE 1 END`
        ), "ASC"],
        ["slot_number", "ASC"],
      ],
    });

    // Fallback: If slots are assigned to flat/resident but don't have direct Vehicle.parking_slot_id, resolve from flat/resident
    const missingSlotFlats = slots.filter((s) => !s.Vehicle && (s.flat_id || s.resident_id));
    let fallbackVehiclesMap = {};
    if (missingSlotFlats.length > 0) {
      const extraVehicles = await Vehicle.findAll({
        where: {
          society_id: societyId,
          [Op.or]: [
            { flat_id: { [Op.in]: missingSlotFlats.map((s) => s.flat_id).filter(Boolean) } },
            { resident_id: userId },
            { resident_id: primaryResidentId },
          ],
        },
        attributes: ["id", "vehicle_number", "vehicle_name", "vehicle_type", "flat_id", "resident_id"],
      });
      extraVehicles.forEach((v) => {
        if (v.flat_id && !fallbackVehiclesMap[`flat_${v.flat_id}`]) {
          fallbackVehiclesMap[`flat_${v.flat_id}`] = v;
        }
        if (v.resident_id && !fallbackVehiclesMap[`res_${v.resident_id}`]) {
          fallbackVehiclesMap[`res_${v.resident_id}`] = v;
        }
      });
    }

    /* 3️⃣ Shape response — trust parking_type from DB directly,
          no workaround needed once adminAssignResidentSlot sets
          parking_type = "EXTRA" correctly on the slot row        */
    const enrichedSlots = slots.map((slot) => {
      const s       = slot.toJSON();
      const vehicle = s.Vehicle || (s.flat_id ? fallbackVehiclesMap[`flat_${s.flat_id}`] : null) || (s.resident_id ? fallbackVehiclesMap[`res_${s.resident_id}`] : null);
      const flat    = s.Flat    || null;

      return {
        id:             s.id,
        slot_number:    s.slot_number,
        parking_floor:  s.parking_floor,
        vehicle_type:   s.vehicle_type,
        parking_type:   s.parking_type,  // ← trust DB directly
        status:         s.status,
        flat_id:        s.flat_id,
        is_occupied:    !!vehicle || s.status === "ASSIGNED" || s.status === "OCCUPIED",
        flat: flat ? {
          id:           flat.id,
          flat_number:  flat.flat_number,
          floor_id:     flat.floor_id,
          flat_type:    flat.flat_type,
          block_name:   flat.Floor?.Block?.name || flat.Block?.name || null,
          floor_number: flat.Floor?.floor_number ?? null,
        } : null,
        linked_vehicle: vehicle ? {
          id:             vehicle.id,
          vehicle_number: vehicle.vehicle_number,
          vehicle_name:   vehicle.vehicle_name,
          vehicle_type:   vehicle.vehicle_type,
        } : null,
      };
    });

    /* 4️⃣ Flat list strictly scoped to active society */
    const flats = await Flat.findAll({
      where:      { id: { [Op.in]: flatIds } },
      attributes: ["id", "flat_number", "floor_id", "block_id", "flat_type"],
      include: [
        {
          model:      Floor,
          required:   false,
          attributes: ["id", "floor_number"],
          include: [{ model: Block, required: false, attributes: ["id", "name"] }],
        },
        { model: Block, required: true, where: { society_id: societyId }, attributes: ["id", "name"] },
      ],
    });

    const flatList = flats.map((f) => ({
      id:           f.id,
      flat_number:  f.flat_number,
      floor_id:     f.floor_id,
      flat_type:    f.flat_type,
      block_name:   f.Floor?.Block?.name || f.Block?.name || null,
      floor_number: f.Floor?.floor_number ?? null,
    }));

    return res.json({ slots: enrichedSlots, flats: flatList });

  } catch (err) {
    console.error("GET MY SLOTS ERROR:", err);
    return res.status(500).json({ message: "Server Error" });
  }
};

/* ═══════════════════════════════════════════
   7️⃣  ALLOCATE PARKING SLOT  (ADMIN / COMMITTEE)
   → Route: POST /parking-slots/allocate
═══════════════════════════════════════════ */
const allocateParkingSlot = async (req, res) => {
  try {
    const {
      slot_id,
      slot_number,
      flat_id,
      resident_id,
      vehicle_id,
      vehicle_number,
      vehicle_type,
      vehicle_name,
      parking_type = "DEFAULT",
    } = req.body;

    const isSuperAdmin = req.user?.role === "SUPER_ADMIN" || req.user?.activeRole === "SUPER_ADMIN";
    const targetSocietyId = resolveTargetSocietyId(req) || req.user?.society_id;

    if (!slot_id && !slot_number) {
      return res.status(400).json({ message: "Slot ID or slot number is required." });
    }

    const where = {};
    if (slot_id) where.id = slot_id;
    else where.slot_number = slot_number;
    if (!isSuperAdmin && targetSocietyId) where.society_id = targetSocietyId;

    const slot = await ParkingSlot.findOne({ where });
    if (!slot) {
      return res.status(404).json({ message: "Parking slot not found." });
    }

    // Resolve Flat & Resident
    let resolvedFlatId = flat_id ? parseInt(flat_id, 10) : null;
    let resolvedResidentId = resident_id ? parseInt(resident_id, 10) : null;

    if (resolvedFlatId && !resolvedResidentId) {
      const flatObj = await Flat.findByPk(resolvedFlatId);
      if (flatObj?.resident_id) {
        resolvedResidentId = flatObj.resident_id;
      }
    } else if (resolvedResidentId && !resolvedFlatId) {
      const flatObj = await Flat.findOne({ where: { resident_id: resolvedResidentId } });
      if (flatObj) {
        resolvedFlatId = flatObj.id;
      }
    }

    // Resolve or Link Vehicle
    let linkedVehicle = null;
    if (vehicle_id) {
      linkedVehicle = await Vehicle.findByPk(vehicle_id);
      if (linkedVehicle) {
        await linkedVehicle.update({
          parking_slot_id: slot.id,
          flat_id: resolvedFlatId || linkedVehicle.flat_id,
          resident_id: resolvedResidentId || linkedVehicle.resident_id,
        });
        if (!resolvedFlatId && linkedVehicle.flat_id) resolvedFlatId = linkedVehicle.flat_id;
        if (!resolvedResidentId && linkedVehicle.resident_id) resolvedResidentId = linkedVehicle.resident_id;
      }
    } else if (vehicle_number && String(vehicle_number).trim()) {
      const cleanPlate = String(vehicle_number).trim().toUpperCase();
      linkedVehicle = await Vehicle.findOne({
        where: {
          society_id: slot.society_id,
          vehicle_number: cleanPlate,
        },
      });

      if (linkedVehicle) {
        await linkedVehicle.update({
          parking_slot_id: slot.id,
          flat_id: resolvedFlatId || linkedVehicle.flat_id,
          resident_id: resolvedResidentId || linkedVehicle.resident_id,
        });
        if (!resolvedFlatId && linkedVehicle.flat_id) resolvedFlatId = linkedVehicle.flat_id;
        if (!resolvedResidentId && linkedVehicle.resident_id) resolvedResidentId = linkedVehicle.resident_id;
      } else {
        linkedVehicle = await Vehicle.create({
          society_id: slot.society_id,
          vehicle_number: cleanPlate,
          vehicle_type: vehicle_type || slot.vehicle_type || "CAR",
          vehicle_name: vehicle_name ? sanitizeText(vehicle_name) : null,
          flat_id: resolvedFlatId,
          resident_id: resolvedResidentId,
          parking_slot_id: slot.id,
        });
      }
    }

    // Update slot status
    slot.status = "ASSIGNED";
    slot.flat_id = resolvedFlatId || null;
    slot.resident_id = resolvedResidentId || null;
    slot.parking_type = parking_type === "EXTRA" ? "EXTRA" : "DEFAULT";
    await slot.save();

    // Auto-approve pending ParkingRequest if one exists
    try {
      const { ParkingRequest } = require("../models");
      if (ParkingRequest && (linkedVehicle || resolvedResidentId)) {
        const reqWhere = {
          society_id: slot.society_id,
          status: "PENDING",
        };
        if (linkedVehicle?.vehicle_number) {
          reqWhere.vehicle_number = linkedVehicle.vehicle_number;
        } else if (resolvedResidentId) {
          reqWhere.resident_id = resolvedResidentId;
        }
        await ParkingRequest.update(
          { status: "APPROVED", assigned_spot: slot.slot_number },
          { where: reqWhere }
        );
      }
    } catch (e) {
      console.warn("Auto-approving parking request skipped:", e.message);
    }

    return res.json({
      success: true,
      message: `Slot ${slot.slot_number} allocated successfully.`,
      slot,
      vehicle: linkedVehicle,
    });
  } catch (err) {
    console.error("ALLOCATE PARKING SLOT ERROR:", err);
    return res.status(500).json({ message: "Server Error", error: err.message });
  }
};

module.exports = {
  createParkingSlots,
  getParkingSlots,
  getAvailableSlots,
  updateParkingSlot,
  deleteParkingSlot,
  revokeSlotAssignment,
  getMyAllocatedSlots,
  allocateParkingSlot,
};
