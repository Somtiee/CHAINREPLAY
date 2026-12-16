// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {TestBase} from "./utils/TestBase.sol";
import {VaultV1} from "../src/VaultV1.sol";
import {VaultV2Broken} from "../src/VaultV2Broken.sol";
import {VaultV2Fixed} from "../src/VaultV2Fixed.sol";

/// @notice Side-by-side regression demonstration used by the ReleaseGuard demo.
///         Same deposit, same withdrawal request, three different outcomes.
contract VaultDifferentialTest is TestBase {
    address internal constant ALICE = address(0xA11CE);
    address internal constant BOB = address(0xB0B);

    function setUp() public {
        vm.deal(ALICE, 10 ether);
        vm.deal(BOB, 10 ether);
    }

    function testFullWithdrawal_V1Fails_V2BrokenSucceeds_V2FixedSucceeds() public {
        VaultV1 v1 = new VaultV1();
        VaultV2Broken broken = new VaultV2Broken();
        VaultV2Fixed v2Fixed = new VaultV2Fixed();

        // V1: full withdrawal reverts.
        vm.startPrank(ALICE);
        v1.deposit{value: 1 ether}();
        vm.expectRevert(abi.encodeWithSelector(VaultV1.WithdrawalNotAllowed.selector, 1 ether, 1 ether));
        v1.withdraw(1 ether);
        vm.stopPrank();

        // V2Broken: full withdrawal succeeds (so it "passes" a naive full-withdraw regression).
        vm.startPrank(ALICE);
        broken.deposit{value: 1 ether}();
        broken.withdraw(1 ether);
        vm.stopPrank();
        assertEq(broken.balanceOf(ALICE), 0);

        // V2Fixed: full withdrawal also succeeds.
        vm.startPrank(ALICE);
        v2Fixed.deposit{value: 1 ether}();
        v2Fixed.withdraw(1 ether);
        vm.stopPrank();
        assertEq(v2Fixed.balanceOf(ALICE), 0);
    }

    function testPartialWithdrawal_V1Passes_V2BrokenFails_V2FixedPasses() public {
        VaultV1 v1 = new VaultV1();
        VaultV2Broken broken = new VaultV2Broken();
        VaultV2Fixed v2Fixed = new VaultV2Fixed();

        // V1: partial withdrawal works (the behaviour ReleaseGuard must not lose).
        vm.startPrank(BOB);
        v1.deposit{value: 1 ether}();
        v1.withdraw(0.4 ether);
        vm.stopPrank();
        assertEq(v1.balanceOf(BOB), 0.6 ether);

        // V2Broken: partial withdrawal reverts (the regression ReleaseGuard must FAIL).
        vm.startPrank(BOB);
        broken.deposit{value: 1 ether}();
        vm.expectRevert(abi.encodeWithSelector(VaultV2Broken.WithdrawalNotAllowed.selector, 0.4 ether, 1 ether));
        broken.withdraw(0.4 ether);
        vm.stopPrank();

        // V2Fixed: partial withdrawal works.
        vm.startPrank(BOB);
        v2Fixed.deposit{value: 1 ether}();
        v2Fixed.withdraw(0.4 ether);
        vm.stopPrank();
        assertEq(v2Fixed.balanceOf(BOB), 0.6 ether);
    }
}
