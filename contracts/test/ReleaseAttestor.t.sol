// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {TestBase} from "./utils/TestBase.sol";
import {ReleaseAttestor} from "../src/ReleaseAttestor.sol";

contract ReleaseAttestorTest is TestBase {
    ReleaseAttestor internal attestor;

    bytes32 internal constant CODE_HASH = keccak256("candidate-code");
    bytes32 internal constant REPORT_HASH = keccak256("report");
    bytes32 internal constant RELEASE_ID = keccak256("release-1");

    event Attested(
        bytes32 indexed reportHash,
        address indexed attestor,
        bytes32 indexed codeHash,
        uint8 verdict,
        bytes32 releaseId,
        uint64 timestamp
    );

    function setUp() public {
        attestor = new ReleaseAttestor();
        vm.warp(1_800_000_000);
    }

    function testAttestStoresAndEmits() public {
        vm.expectEmit(true, true, true, true);
        emit Attested(REPORT_HASH, address(this), CODE_HASH, 2, RELEASE_ID, uint64(block.timestamp));

        attestor.attest(CODE_HASH, REPORT_HASH, 2, RELEASE_ID);

        ReleaseAttestor.Attestation memory a = attestor.getAttestation(REPORT_HASH);
        assertTrue(attestor.isAttested(REPORT_HASH), "should be attested");
        assertEq(a.attestor, address(this));
        assertEq(a.codeHash, CODE_HASH);
        assertEq(a.reportHash, REPORT_HASH);
        assertEq(uint256(a.verdict), 2);
        assertEq(a.releaseId, RELEASE_ID);
        assertEq(uint256(a.timestamp), block.timestamp);
    }

    function testAllDocumentedVerdictCodesAreAccepted() public {
        bytes32[3] memory hashes = [keccak256("r0"), keccak256("r1"), keccak256("r2")];
        for (uint8 v = 0; v <= 2; v++) {
            attestor.attest(CODE_HASH, hashes[v], v, RELEASE_ID);
            assertEq(uint256(attestor.getAttestation(hashes[v]).verdict), uint256(v));
        }
    }

    function testAttestRejectsInvalidInputs() public {
        vm.expectRevert(ReleaseAttestor.InvalidCodeHash.selector);
        attestor.attest(bytes32(0), REPORT_HASH, 0, RELEASE_ID);

        vm.expectRevert(ReleaseAttestor.InvalidReportHash.selector);
        attestor.attest(CODE_HASH, bytes32(0), 0, RELEASE_ID);

        vm.expectRevert(ReleaseAttestor.InvalidReleaseId.selector);
        attestor.attest(CODE_HASH, REPORT_HASH, 0, bytes32(0));

        vm.expectRevert(abi.encodeWithSelector(ReleaseAttestor.InvalidVerdict.selector, 3));
        attestor.attest(CODE_HASH, REPORT_HASH, 3, RELEASE_ID);
    }

    function testDuplicateAttestationRevertsAndOriginalIsPreserved() public {
        attestor.attest(CODE_HASH, REPORT_HASH, 0, RELEASE_ID);

        vm.prank(address(0xBEEF));
        vm.expectRevert(abi.encodeWithSelector(ReleaseAttestor.AlreadyAttested.selector, REPORT_HASH));
        attestor.attest(keccak256("other-code"), REPORT_HASH, 2, keccak256("release-2"));

        ReleaseAttestor.Attestation memory a = attestor.getAttestation(REPORT_HASH);
        assertEq(a.attestor, address(this));
        assertEq(uint256(a.verdict), 0);
        assertEq(a.releaseId, RELEASE_ID);
    }

    function testGetAttestationRevertsForUnknownReport() public {
        vm.expectRevert(abi.encodeWithSelector(ReleaseAttestor.NotAttested.selector, REPORT_HASH));
        attestor.getAttestation(REPORT_HASH);
        assertFalse(attestor.isAttested(REPORT_HASH), "unknown report must not be attested");
    }

    function testLaterAttestorCannotOverwriteAnExistingCommitment() public {
        attestor.attest(CODE_HASH, REPORT_HASH, 2, RELEASE_ID);

        vm.prank(address(0xCAFE));
        vm.expectRevert(abi.encodeWithSelector(ReleaseAttestor.AlreadyAttested.selector, REPORT_HASH));
        attestor.attest(CODE_HASH, REPORT_HASH, 0, RELEASE_ID);

        assertEq(uint256(attestor.getAttestation(REPORT_HASH).verdict), 2);
    }
}
