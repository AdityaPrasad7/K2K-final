import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import mongoose from 'mongoose';

/**
 * Global QR Scan API
 * Scans QR IDs across all three projects (Konkrete Klinkers, Falcon Facade, Iron Smith)
 * Returns: work order number, job order number, project name, client name, 
 *          PO qty, planned qty, packed qty, dispatched qty
 */
export const scanGlobalQR = asyncHandler(async (req, res) => {
    const { qr_id } = req.query;
    
    if (!qr_id) {
        throw new ApiError(400, 'QR ID is required');
    }

    // Extract QR ID from Iron Smith format if needed (joborder/JO-XXX/product/ID -> ID)
    let extractedQrId = qr_id;
    if (qr_id.includes('joborder/') && qr_id.includes('/product/')) {
        // Format: joborder/JO-012/product/49484747
        const parts = qr_id.split('/product/');
        if (parts.length > 1) {
            extractedQrId = parts[1];
        }
    }

    // Try to find in each project
    let result = null;
    let projectType = null;

    // 1. Check Konkrete Klinkers (Packing collection)
    const konkretePacking = await mongoose.model('Packing').findOne({ qr_id: extractedQrId })
        .populate({
            path: 'work_order',
            select: 'work_order_number',
            populate: [
                {
                    path: 'client_id',
                    select: 'name'
                },
                {
                    path: 'project_id',
                    select: 'name'
                }
            ]
        })
        .populate('product', 'description')
        .lean();

    if (konkretePacking) {
        projectType = 'konkrete_klinkers';
        
        // Get job order if exists
        const jobOrder = await mongoose.model('JobOrder')
            .findOne({ work_order: konkretePacking.work_order?._id })
            .select('job_order_id')
            .lean();

        // Calculate packed and dispatched quantities
        const packingRecords = await mongoose.model('Packing').find({
            work_order: konkretePacking.work_order?._id,
            product: konkretePacking.product?._id
        }).lean();

        const packedQty = packingRecords
            .filter(p => p.delivery_stage === 'Packed' || p.delivery_stage === 'Dispatched' || p.delivery_stage === 'Delivered')
            .reduce((sum, p) => sum + (p.product_quantity || 0), 0);

        const dispatchedQty = packingRecords
            .filter(p => p.delivery_stage === 'Dispatched' || p.delivery_stage === 'Delivered')
            .reduce((sum, p) => sum + (p.product_quantity || 0), 0);

        // Get PO quantity from work order
        const workOrder = await mongoose.model('WorkOrder')
            .findById(konkretePacking.work_order?._id)
            .select('products')
            .lean();

        const poQty = workOrder?.products?.find(p => 
            p.product_id?.toString() === konkretePacking.product?._id?.toString()
        )?.po_quantity || 0;

        // Get planned quantity from job order
        const plannedQty = jobOrder?.products?.find(p => 
            p.product?.toString() === konkretePacking.product?._id?.toString()
        )?.planned_quantity || 0;

        result = {
            project_type: projectType,
            qr_id: extractedQrId,
            work_order_number: konkretePacking.work_order?.work_order_number || null,
            job_order_number: jobOrder?.job_order_id || null,
            project_name: konkretePacking.work_order?.project_id?.name || null,
            client_name: konkretePacking.work_order?.client_id?.name || null,
            po_quantity: poQty,
            planned_quantity: plannedQty,
            packed_quantity: packedQty,
            dispatched_quantity: dispatchedQty,
            product_name: konkretePacking.product?.description || null,
            delivery_stage: konkretePacking.delivery_stage || null
        };
    }

    // 2. Check Falcon Facade (falconPacking collection)
    if (!result) {
        const falconPacking = await mongoose.model('falconPacking').findOne({ qr_id: extractedQrId })
            .populate({
                path: 'work_order',
                select: 'work_order_number',
                populate: [
                    {
                        path: 'client_id',
                        select: 'name'
                    },
                    {
                        path: 'project_id',
                        select: 'name'
                    }
                ]
            })
            .populate({
                path: 'job_order_id',
                select: 'job_order_id'
            })
            .populate('product', 'name')
            .lean();

        if (falconPacking) {
            projectType = 'falcon_facade';

            // Calculate packed and dispatched quantities
            const packingRecords = await mongoose.model('falconPacking').find({
                work_order: falconPacking.work_order?._id,
                product: falconPacking.product?._id
            }).lean();

            const packedQty = packingRecords
                .filter(p => p.delivery_stage === 'Packed' || p.delivery_stage === 'Dispatched' || p.delivery_stage === 'Delivered')
                .reduce((sum, p) => sum + (p.semi_finished_quantity || 0), 0);

            const dispatchedQty = packingRecords
                .filter(p => p.delivery_stage === 'Dispatched' || p.delivery_stage === 'Delivered')
                .reduce((sum, p) => sum + (p.semi_finished_quantity || 0), 0);

            // Get PO quantity from work order
            const workOrder = await mongoose.model('falconWorkOrder')
                .findById(falconPacking.work_order?._id)
                .select('products')
                .lean();

            const poQty = workOrder?.products?.find(p => 
                p.product_name === falconPacking.product?.name
            )?.po_quantity || 0;

            // Get planned quantity from job order
            const jobOrder = await mongoose.model('falconJobOrder')
                .findById(falconPacking.job_order_id?._id)
                .select('products')
                .lean();

            const plannedQty = jobOrder?.products?.find(p => 
                p.product?.toString() === falconPacking.product?._id?.toString()
            )?.po_quantity || 0;

            result = {
                project_type: projectType,
                qr_id: extractedQrId,
                work_order_number: falconPacking.work_order?.work_order_number || null,
                job_order_number: falconPacking.job_order_id?.job_order_id || null,
                project_name: falconPacking.work_order?.project_id?.name || null,
                client_name: falconPacking.work_order?.client_id?.name || null,
                po_quantity: poQty,
                planned_quantity: plannedQty,
                packed_quantity: packedQty,
                dispatched_quantity: dispatchedQty,
                product_name: falconPacking.product?.name || null,
                delivery_stage: falconPacking.delivery_stage || null
            };
        }
    }

    // 3. Check Iron Smith (ironJobOrder collection - products array)
    if (!result) {
        // Search in all job orders for matching qr_code_id
        const jobOrders = await mongoose.model('ironJobOrder')
            .find({ 'products.qr_code_id': extractedQrId })
            .populate({
                path: 'work_order',
                select: 'workOrderNumber',
                populate: [
                    {
                        path: 'clientId',
                        select: 'name'
                    },
                    {
                        path: 'projectId',
                        select: 'name'
                    }
                ]
            })
            .populate({
                path: 'products.shape',
                select: 'shape_code'
            })
            .lean();

        if (jobOrders.length > 0) {
            projectType = 'iron_smith';
            const jobOrder = jobOrders[0];
            const product = jobOrder.products.find(p => p.qr_code_id === extractedQrId);

            if (product) {
                // Get PO quantity from work order
                const workOrder = await mongoose.model('ironWorkOrder')
                    .findById(jobOrder.work_order?._id)
                    .select('products')
                    .lean();

                const shapeId = product.shape?._id || product.shape;
                const workOrderProduct = workOrder?.products?.find(p => {
                    const pShapeId = p.shapeId?._id || p.shapeId;
                    return pShapeId?.toString() === shapeId?.toString();
                });

                const poQty = workOrderProduct?.quantity || 0;
                const plannedQty = product.planned_quantity || 0;
                const packedQty = product.packed_quantity || 0;
                const dispatchedQty = product.dispatched_quantity || 0;

                result = {
                    project_type: projectType,
                    qr_id: extractedQrId,
                    work_order_number: jobOrder.work_order?.workOrderNumber || null,
                    job_order_number: jobOrder.job_order_number || null,
                    project_name: jobOrder.work_order?.projectId?.name || null,
                    client_name: jobOrder.work_order?.clientId?.name || null,
                    po_quantity: poQty,
                    planned_quantity: plannedQty,
                    packed_quantity: packedQty,
                    dispatched_quantity: dispatchedQty,
                    product_name: product.shape?.shape_code || null,
                    delivery_stage: null // Iron Smith doesn't have delivery_stage in job order
                };
            }
        }
    }

    if (!result) {
        throw new ApiError(404, `QR ID ${qr_id} not found in any project`);
    }

    return res.status(200).json(
        new ApiResponse(200, result, 'QR code scanned successfully')
    );
});
