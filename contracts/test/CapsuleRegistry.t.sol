// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {TestBase, Log} from "./utils/TestBase.sol";
import {CapsuleRegistry} from "../src/CapsuleRegistry.sol";

contract CapsuleRegistryTest is TestBase {
    CapsuleRegistry internal registry;

    bytes32 internal constant HASH_A = keccak256("capsule-a");
    bytes32 internal constant HASH_B = keccak256("capsule-b");
    bytes32 internal constant URI_HASH = keccak256("ipfs://example");

    event Anchored(bytes32 indexed contentHash, address indexed author, uint8 kind, bytes32 uriHash, uint64 timestamp);

    function setUp() public {
        registry = new CapsuleRegistry();
        vm.warp(1_800_000_000);
    }

    function testAnchorStoresAndEmits() public {
        vm.expectEmit(true, true, false, true);
        emit Anchored(HASH_A, address(this), 1, URI_HASH, uint64(block.timestamp));

        registry.anchor(HASH_A, 1, URI_HASH);

        CapsuleRegistry.Anchor memory a = registry.getAnchor(HASH_A);
        assertTrue(registry.isAnchored(HASH_A), "should be anchored");
        assertEq(a.author, address(this));
        assertEq(uint256(a.kind), 1);
        assertEq(a.uriHash, URI_HASH);
        assertEq(uint256(a.timestamp), block.timestamp);
    }

    function testGetAnchorRevertsForUnknownHash() public {
        vm.expectRevert(abi.encodeWithSelector(CapsuleRegistry.NotAnchored.selector, HASH_B));
        registry.getAnchor(HASH_B);
        assertFalse(registry.isAnchored(HASH_B), "unknown hash must not be anchored");
    }

    function testAnchorRejectsZeroHash() public {
        vm.expectRevert(CapsuleRegistry.InvalidContentHash.selector);
        registry.anchor(bytes32(0), 1, bytes32(0));
    }

    function testAnchorRejectsZeroKind() public {
        vm.expectRevert(CapsuleRegistry.InvalidKind.selector);
        registry.anchor(HASH_A, 0, bytes32(0));
    }

    function testAnchorIsIdempotentPerHash() public {
        registry.anchor(HASH_A, 1, URI_HASH);
        assertTrue(registry.isAnchored(HASH_A), "anchor should persist");
        CapsuleRegistry.Anchor memory first = registry.getAnchor(HASH_A);

        vm.recordLogs();
        registry.anchor(HASH_A, 9, keccak256("other-uri"));
        Log[] memory logs = vm.getRecordedLogs();

        assertEq(logs.length, 0);
        CapsuleRegistry.Anchor memory second = registry.getAnchor(HASH_A);
        assertEq(second.author, first.author);
        assertEq(uint256(second.kind), 1);
        assertEq(second.uriHash, URI_HASH);
        assertEq(uint256(second.timestamp), uint256(first.timestamp));
    }

    function testLaterCallerCannotOverwriteAnchor() public {
        registry.anchor(HASH_A, 1, URI_HASH);

        vm.prank(address(0xBEEF));
        registry.anchor(HASH_A, 5, bytes32(0));

        CapsuleRegistry.Anchor memory a = registry.getAnchor(HASH_A);
        assertEq(a.author, address(this));
        assertEq(uint256(a.kind), 1);
        assertEq(a.uriHash, URI_HASH);
    }

    function testFuzzAnchorAndRetrieve(bytes32 contentHash, uint8 kind, bytes32 uriHash) public {
        if (contentHash == bytes32(0) || kind == 0) {
            bool reverted = false;
            try registry.anchor(contentHash, kind, uriHash) {
                reverted = false;
            } catch {
                reverted = true;
            }
            assertTrue(reverted, "invalid input must revert");
            return;
        }
        registry.anchor(contentHash, kind, uriHash);
        CapsuleRegistry.Anchor memory a = registry.getAnchor(contentHash);
        assertEq(a.author, address(this));
        assertEq(uint256(a.kind), uint256(kind));
        assertEq(a.uriHash, uriHash);
    }
}
