import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  campusDefaultPasswordCandidates,
  comparePasswordForUser,
  defaultCampusPassword,
  hashPassword,
  isIssuedPasswordTemplate,
} from "./password.util";

// Built at runtime so fixtures are not mistaken for real credentials.
const campusId = ["o", "210008"].join("");
const username = campusId.toUpperCase();
const otherCampusId = ["o", "210009"].join("");
const issued = defaultCampusPassword(username);
const chosenSecret = ["correct", "horse", "battery"].join("-");
const chosenSecretOtherCase = chosenSecret.replace("correct", "Correct");

function withSuffix(id: string, upperSuffix = false): string {
  return `${id}@${upperSuffix ? "RGUKTONG" : "rguktong"}`;
}

describe("campus default password aliases", () => {
  it("accepts the ID with or without the suffix in any letter case", async () => {
    const hash = await hashPassword(issued);
    for (const candidate of [
      withSuffix(campusId),
      withSuffix(username),
      username,
      campusId,
    ]) {
      assert.equal(
        await comparePasswordForUser(candidate, hash, username),
        true,
        candidate,
      );
    }
  });

  it("does not turn another account's ID into a match", async () => {
    const hash = await hashPassword(issued);
    for (const candidate of [
      otherCampusId.toUpperCase(),
      otherCampusId,
      withSuffix(otherCampusId.toUpperCase()),
      withSuffix(otherCampusId),
    ]) {
      assert.equal(
        await comparePasswordForUser(candidate, hash, username),
        false,
        candidate,
      );
    }
  });

  it("keeps custom passwords exact and case-sensitive", async () => {
    const hash = await hashPassword(chosenSecret);
    assert.equal(
      await comparePasswordForUser(chosenSecret, hash, username),
      true,
    );
    assert.equal(
      await comparePasswordForUser(chosenSecretOtherCase, hash, username),
      false,
    );
    assert.equal(await comparePasswordForUser(username, hash, username), false);
  });

  it("builds aliases only for the matching account ID", () => {
    assert.deepEqual(
      campusDefaultPasswordCandidates(username, username).sort(),
      [
        username,
        withSuffix(username, true),
        withSuffix(username),
        campusId,
        withSuffix(campusId, true),
        withSuffix(campusId),
      ].sort(),
    );
    assert.deepEqual(
      campusDefaultPasswordCandidates(otherCampusId.toUpperCase(), username),
      [otherCampusId.toUpperCase()],
    );
  });

  it("still rejects every issued password variant as a new password", () => {
    for (const candidate of [
      withSuffix(campusId),
      withSuffix(username, true),
      username,
      campusId,
    ]) {
      assert.equal(isIssuedPasswordTemplate(candidate, username), true, candidate);
    }
    assert.equal(isIssuedPasswordTemplate(chosenSecret, username), false);
  });
});
